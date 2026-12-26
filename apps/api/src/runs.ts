import type pg from "pg";
import type { FastifyBaseLogger } from "fastify";
import { withScope } from "./db.ts";
import { extend, settle } from "./budget.ts";
import { HttpError } from "./errors.ts";
import { compact } from "./compact.ts";
import { IMAGE_TOKENS } from "./files/files.ts";
import { extractCreations, saveFile } from "./files/library.ts";
import type { Brand } from "./brand.ts";
import type { Step, Toolbox } from "./tools/index.ts";
import type { FileStore } from "./files/store.ts";
import { imageFormat } from "./gateway/images.ts";
import { ceilingNano, costNano, estimateTokens, fitOutput, UserError, type ChatMessage, type PriceTier, type ProviderAdapter, type Reasoning, type StreamEvent, type Usage } from "./gateway/types.ts";

export interface RunSpec {
  /** `ownerId` es quien creó la conversación; `userId`, quien pregunta y paga. Difieren en un chat compartido. */
  tenantId: string; ownerId: string; userId: string; departmentId: string | null; conversationId: string; messageId: string; ledgerId: string;
  providerModelId: string; system: string; messages: ChatMessage[]; maxOutputTokens: number;
  /** Techo del modelo, para reintentar con más margen si gastó todo razonando. */
  modelMaxOutput: number;
  reasoning?: Reasoning; temperature?: number;
  cache?: boolean;
  /** Tope de costo por mensaje, que comparten todos los tramos. */
  maxRequestNano: number;
  /** Solo al crear imágenes: proporción, nombre del archivo sin extensión y salida que se cobra si se detiene. */
  aspect?: string; imageName?: string; imageTokens?: number;
  prices: PriceTier[]; adapter: ProviderAdapter;
  tools?: Toolbox;
}
export type RunEvent = { type: "delta" | "snapshot"; text: string } | { type: "steps"; steps: Step[] } | { type: "done" };
type Listener = (e: RunEvent) => void;
interface Run { text: string; steps: Step[]; listeners: Set<Listener>; abort: AbortController; stopped: boolean; finished: Promise<void> }

const TIMEOUT_MS = 10 * 60_000;
/** Tramos que puede encadenar una respuesta larga antes de rendirse. */
const MAX_PARTS = 6;
/** Veces que el modelo puede pedir herramientas antes de tener que responder. */
const MAX_ROUNDS = 10;
const CONTINUE = "Tu respuesta anterior se cortó por longitud. Escribe solo lo que falta, desde la línea siguiente a la última que escribiste. No repitas nada, no saludes, no expliques y no vuelvas a abrir el bloque de código si ya estaba abierto. Ve cerrando el contenido y termina.";
const SAVE_EVERY_MS = 2000;
export const promptTokens = (system: string, messages: ChatMessage[]) =>
  estimateTokens(system) + messages.reduce((n, m) => n + estimateTokens(m.content) + 8 + (m.files ?? []).reduce((t, f) => t + f.tokens, 0) + (m.results ?? []).reduce((t, r) => t + estimateTokens(r.text) + 20, 0) + (m.raw ? estimateTokens(JSON.stringify(m.raw)) : 0), 0);

export function explain(err: Error) {
  if (err instanceof UserError) return err.message;
  if (/not available for this account/i.test(err.message)) return "La cuenta de AWS todavía no tiene acceso a este modelo.";
  if (/use case details/i.test(err.message)) return "Falta enviar a Anthropic el formulario de uso, en la consola de Amazon Bedrock.";
  if (/Credential|Token|AccessDenied|UnrecognizedClient|Signature|Unauthorized/i.test(err.name)) return "La conexión con AWS no está configurada, venció o no tiene permiso para este modelo. Avisa al administrador.";
  if (/Throttling|ServiceQuota|ServiceUnavailable/i.test(err.name)) return "El modelo está saturado. Inténtalo de nuevo en un momento.";
  if (/Validation/i.test(err.name)) return "El modelo no aceptó la solicitud o alguno de los archivos.";
  return "El proveedor no pudo completar la respuesta.";
}

const openFence = (text: string) => (text.match(/^ {0,3}```/gm)?.length ?? 0) % 2 === 1;
/** Descarta la última línea si quedó a medias, para unir los tramos en un salto de línea. */
export function trimPartial(text: string) {
  const at = text.lastIndexOf("\n") + 1;
  return at > 0 && text.length - at <= 500 ? text.slice(0, at) : text;
}
/** Quita del nuevo tramo la apertura repetida del bloque y las líneas que ya estaban escritas. */
export function joinPart(before: string, part: string) {
  let next = openFence(before) ? part.replace(/^\s*```[^\n]*\n/, "") : part;
  for (let n = Math.min(before.length, next.length, 600); n >= 12; n--)
    if (before.endsWith(next.slice(0, n))) { next = next.slice(n); break; }
  return next;
}
const JOIN_WINDOW = 800;

/** La generación vive en el servidor: perder la conexión del navegador no la interrumpe. */
export class RunManager {
  #runs = new Map<string, Run>();
  #pool: pg.Pool;
  #log: FastifyBaseLogger;
  #files: FileStore;
  #brand: Brand;
  #inference: { simulated: boolean; adapterFor: (name: string) => ProviderAdapter };
  /** Tareas posteriores a cada respuesta, por conversación: guardar sus archivos y resumir lo antiguo. */
  #after = new Map<string, Promise<void>>();
  constructor(pool: pg.Pool, log: FastifyBaseLogger, files: FileStore, brand: Brand, inference: { simulated: boolean; adapterFor: (name: string) => ProviderAdapter }) {
    this.#pool = pool; this.#log = log; this.#files = files; this.#brand = brand; this.#inference = inference;
  }

  async #saveImage(spec: RunSpec, bytes: Uint8Array) {
    const format = imageFormat(bytes);
    if (!format) throw new Error("El proveedor devolvió una imagen en un formato desconocido");
    const { tenantId, userId, messageId } = spec;
    await saveFile(this.#files, (fn) => withScope(this.#pool, { tenantId, userId }, fn), {
      tenantId, userId, messageId, name: `${spec.imageName ?? "imagen"}.${format === "jpeg" ? "jpg" : format}`, kind: "image", format, origin: "generated", bytes, tokens: IMAGE_TOKENS });
  }

  start(spec: RunSpec) {
    const run: Run = { text: "", steps: spec.tools?.steps ?? [], listeners: new Set(), abort: new AbortController(), stopped: false, finished: Promise.resolve() };
    this.#runs.set(spec.messageId, run);
    run.finished = this.#execute(spec, run)
      .catch((err) => this.#log.error({ err, ledgerId: spec.ledgerId }, "no se pudo conciliar la ejecución"))
      .finally(() => {
        spec.tools?.close();
        this.#runs.delete(spec.messageId);
        for (const l of run.listeners) l({ type: "done" });
        const before = this.#after.get(spec.conversationId);
        const task = (async () => { await before; await this.#afterwards(spec, run.text); })().finally(() => { if (this.#after.get(spec.conversationId) === task) this.#after.delete(spec.conversationId); });
        this.#after.set(spec.conversationId, task);
      });
  }
  async #afterwards(spec: RunSpec, text: string) {
    const { tenantId, ownerId, userId, departmentId, conversationId, messageId } = spec;
    const failed = (what: string) => (err: Error) => this.#log.warn({ messageId, errName: err.name, errMessage: err.message }, what);
    if (text.includes("```")) await extractCreations(this.#pool, this.#files, this.#brand, { tenantId, ownerId, userId, id: messageId }).catch(failed("no se guardaron los archivos de la respuesta; se reintentará"));
    await compact({ pool: this.#pool, ...this.#inference, institution: this.#brand.institution }, { tenantId, ownerId, userId, departmentId, conversationId }).catch(failed("no se pudo resumir la conversación; se reintentará con la próxima respuesta"));
  }
  /** Espera a las respuestas en curso y a sus tareas. */
  async idle() {
    while (this.#runs.size || this.#after.size) await Promise.all([...[...this.#runs.values()].map((r) => r.finished), ...this.#after.values()]);
  }

  async #execute(spec: RunSpec, run: Run) {
    const started = Date.now();
    const scope = { tenantId: spec.tenantId, userId: spec.ownerId };
    const total: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    let cost = 0, estimated = false, charged = false;
    let error: string | undefined;
    let savedAt = started;
    const signal = AbortSignal.any([run.abort.signal, AbortSignal.timeout(TIMEOUT_MS)]);
    const add = async (text: string) => {
      if (!text) return;
      run.text += text;
      for (const l of run.listeners) l({ type: "delta", text });
      if (Date.now() - savedAt > SAVE_EVERY_MS) {
        savedAt = Date.now();
        await withScope(this.#pool, scope, (db) => db.query("update messages set content=$2 where id=$1", [spec.messageId, run.text]));
      }
    };
    /** Conversación con lo consultado hasta ahora; las continuaciones se agregan aparte. */
    let history = spec.messages, from = 0, rounds = 0, tools = spec.tools;
    if (tools) try {
      const schema = await tools.schema();
      if (schema) history = [...history.slice(0, -1), { ...history.at(-1)!, content: `${schema}\n\n${history.at(-1)!.content}` }];
    } catch (err) { this.#log.warn({ ledgerId: spec.ledgerId, errMessage: (err as Error).message }, "no se pudieron cargar las tablas"); }
    let messages = history, maxOutputTokens = spec.maxOutputTokens, reasoning = spec.reasoning;
    const inputNow = () => promptTokens(spec.system, messages) + (tools ? estimateTokens(JSON.stringify(tools.specs)) : 0);
    /** Reserva lo que costaría la próxima llamada. */
    const reserveNext = async () => {
      const inputTokens = inputNow();
      maxOutputTokens = Math.max(1000, fitOutput(spec.prices, inputTokens, maxOutputTokens, spec.maxRequestNano - cost));
      const amount = ceilingNano(spec.prices, inputTokens, maxOutputTokens, spec.cache);
      await withScope(this.#pool, scope, (db) => extend(db, spec.ledgerId, cost + amount));
    };
    const showSteps = () => { for (const l of run.listeners) l({ type: "steps", steps: run.steps }); };
    for (let part = 1; !signal.aborted; part++) {
      const before = run.text;
      let usage: Usage | undefined, asked: Extract<StreamEvent, { type: "tools" }> | undefined, cut = false, produced = "", pending = messages !== history && before ? "" : null;
      const flush = async () => { if (pending !== null) { const text = joinPart(before, pending); pending = null; await add(text); } };
      try {
        for await (const ev of spec.adapter.stream({ ...spec, tools: tools?.specs, messages, maxOutputTokens, reasoning, signal })) {
          if (ev.type === "usage") usage = ev.usage;
          else if (ev.type === "truncated") cut = true;
          else if (ev.type === "tools") asked = ev;
          else if (ev.type === "image") await this.#saveImage(spec, ev.bytes);
          else {
            produced += ev.text;
            if (pending === null && run.text && !run.text.endsWith("\n") && from === run.text.length && rounds) await add("\n\n");
            // El inicio de cada continuación se retiene un momento para quitar lo repetido.
            if (pending === null) await add(ev.text);
            else { pending += ev.text; if (pending.length >= JOIN_WINDOW) await flush(); }
          }
        }
      } catch (err) {
        // Un modelo sin herramientas responde igual, sin ellas.
        if (tools && !rounds && !produced && /\btools?\b|toolConfig/i.test((err as Error).message) && /Validation/i.test((err as Error).name)) { tools = undefined; part = 0; continue; }
        if (!run.stopped) {
          error = signal.aborted ? "La respuesta superó el tiempo máximo." : explain(err as Error);
          this.#log.error({ ledgerId: spec.ledgerId, errName: (err as Error).name, errMessage: (err as Error).message }, "fallo de inferencia");
        }
      }
      await flush();
      // Sin consumo informado se estima; si falló antes de producir texto, no se cobra.
      if (usage || !error || produced || signal.aborted) {
        const u = usage ?? { inputTokens: inputNow(), outputTokens: spec.imageTokens ?? estimateTokens(produced), cacheReadTokens: 0, cacheWriteTokens: 0 };
        for (const k of Object.keys(total) as (keyof Usage)[]) total[k] += u[k];
        cost += costNano(spec.prices, u); // por tramo: el precio depende de la entrada de cada llamada
        estimated ||= !usage; charged = true;
      }
      if (asked && tools && !error && !run.stopped) {
        await flush();
        if (++rounds > MAX_ROUNDS) { error = "El modelo hizo demasiadas consultas sin terminar. Haz una pregunta más concreta."; break; }
        const results = rounds === MAX_ROUNDS ? asked.calls.map((c) => ({ id: c.id, text: "No quedan más consultas. Responde ahora con lo que tienes.", error: true })) : await tools.run(asked.calls, signal, showSteps);
        cost += tools.takeCost();
        if (signal.aborted) { if (!run.stopped) error = "La respuesta superó el tiempo máximo."; break; }
        const reply = (r: typeof results) => { messages = history = [...prior, { role: "assistant", content: "", raw: asked!.raw }, { role: "user", content: "", results: r }]; };
        const prior = messages;
        reply(results); from = run.text.length; part = 0;
        try { await reserveNext(); } catch (err) {
          if (!(err instanceof HttpError)) throw err;
          // Lo consultado no cabe en el presupuesto: se intenta cerrar la respuesta sin ello.
          reply(results.map((r) => ({ id: r.id, text: `${r.text.slice(0, 1500)}\n(Recortado: no queda presupuesto para más consultas. Responde ya con lo que tienes y dilo.)` })));
          try { await reserveNext(); } catch (e) { if (!(e instanceof HttpError)) throw e; error = `La respuesta quedó incompleta. ${e.message}`; break; }
        }
        continue;
      }
      if (!cut || error || run.stopped) break;
      const close = () => (openFence(run.text) ? "\n```" : "");
      if (part === MAX_PARTS) { await add(`${close()}\n\n*[La respuesta es demasiado larga. Pide la parte que falta.]*`); break; }
      if (run.text.slice(from).trim()) {
        const kept = run.text.slice(0, from) + trimPartial(run.text.slice(from));
        if (kept !== run.text) { run.text = kept; for (const l of run.listeners) l({ type: "snapshot", text: kept }); }
        messages = [...history, { role: "assistant", content: run.text.slice(from) }, { role: "user", content: CONTINUE }];
      } else if (!reasoning || reasoning.level === reasoning.min) maxOutputTokens = Math.min(spec.modelMaxOutput, maxOutputTokens * 2); // gastó todo razonando
      // Para terminar basta el razonamiento mínimo: lo que queda de margen es para escribir.
      if (reasoning) reasoning = { ...reasoning, level: reasoning.min };
      try { await reserveNext(); } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        await add(close());
        error = `La respuesta quedó incompleta. ${err.message}`;
        break;
      }
      this.#log.info({ ledgerId: spec.ledgerId, part, chars: run.text.length }, "respuesta larga: continúa en otro tramo");
    }
    await withScope(this.#pool, scope, async (db) => {
      await settle(db, spec.ledgerId, { status: charged ? "settled" : "released", usage: total, costNano: cost, estimated, durationMs: Date.now() - started });
      await db.query("update messages set content=$2, status=$3, error=$4, steps=$5 where id=$1",
        [spec.messageId, run.text, error ? "error" : run.stopped ? "stopped" : "complete", error ?? null, run.steps.length ? JSON.stringify(run.steps) : null]);
    });
  }

  /** Quien llama ya comprobó el acceso a la conversación. Devuelve lo generado hasta ahora y suscribe a lo siguiente, sin huecos entre ambos. */
  subscribe(messageId: string, listener: Listener) {
    const run = this.#runs.get(messageId);
    if (!run) return;
    run.listeners.add(listener);
    return { text: run.text, steps: run.steps, unsubscribe: () => run.listeners.delete(listener) };
  }
  async stop(messageId: string) {
    const run = this.#runs.get(messageId);
    if (!run) return false;
    run.stopped = true;
    run.abort.abort();
    await run.finished;
    return true;
  }
  async shutdown() {
    await Promise.all([...this.#runs.keys()].map((id) => this.stop(id)));
    await this.idle();
  }

  /** Reservas sin ejecución viva (caída del servidor): se cobra lo guardado, estimado. */
  async sweep() {
    const tenants = (await this.#pool.query("select tenant_ids() as id")).rows;
    for (const { id: tenantId } of tenants) {
      const open = await withScope(this.#pool, { tenantId }, async (db) =>
        (await db.query("select l.id, conversation_owner(l.conversation_id) as owner_id, l.message_id, l.model_id, l.price_effective_from from usage_ledger l where l.status='reserved' and l.created_at < now() - case l.purpose when 'summary' then interval '3 minutes' else interval '1 minute' end")).rows);
      for (const l of open) {
        if (this.#runs.has(l.message_id)) continue;
        await withScope(this.#pool, { tenantId, userId: l.owner_id ?? undefined }, async (db) => {
          const m = (await db.query("select content, context from messages where id=$1", [l.message_id])).rows[0];
          const prices = (await db.query("select * from model_prices where model_id=$1 and effective_from=$2", [l.model_id, l.price_effective_from])).rows;
          const usage: Usage = { inputTokens: m?.context?.sent ?? 0, outputTokens: estimateTokens(m?.content ?? ""), cacheReadTokens: 0, cacheWriteTokens: 0 };
          await settle(db, l.id, { status: "settled", usage, costNano: costNano(prices, usage), estimated: true, durationMs: null });
          await db.query("update messages set status='error', error='El servidor se reinició durante la respuesta.' where id=$1 and status='streaming'", [l.message_id]);
        });
        this.#log.warn({ ledgerId: l.id }, "reserva huérfana conciliada");
      }
    }
  }
}
