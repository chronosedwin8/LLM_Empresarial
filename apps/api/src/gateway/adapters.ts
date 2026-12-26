import { setTimeout as sleep } from "node:timers/promises";
import { BedrockRuntimeClient, ConverseStreamCommand, type ContentBlock, type ConverseStreamOutput, type ImageFormat } from "@aws-sdk/client-bedrock-runtime";
import type { Config } from "../config.ts";
import { GoogleImageAdapter, SimulatedImageAdapter } from "./images.ts";
import { estimateTokens, type ChatMessage, type ChatRequest, type ProviderAdapter, type Reasoning, type StreamEvent } from "./types.ts";

/** Respuestas locales deterministas. No usa la red. */
export class SimulatedAdapter implements ProviderAdapter {
  delayMs: number;
  constructor(delayMs = 25) { this.delayMs = delayMs; }
  async *stream({ messages, system, signal, tools }: ChatRequest): AsyncIterable<StreamEvent> {
    const results = messages.at(-1)?.results, last = messages.findLast((m) => !m.raw && !m.results)?.content ?? "";
    // [[usar calcular {"consulta":"select 1"}]] ensaya las herramientas; varias seguidas se piden en rondas.
    const wanted = [...last.matchAll(/\[\[usar (\w+) (\{.*?\})\]\]/g)], done = messages.filter((m) => m.raw).length, next = wanted[done];
    if (next && tools?.some((t) => t.name === next[1])) {
      const call = { id: `sim-${done}`, name: next[1]!, input: JSON.parse(next[2]!) };
      yield { type: "delta", text: "Voy a consultarlo." };
      yield { type: "usage", usage: { inputTokens: estimateTokens(system + last), outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 } };
      yield { type: "tools", calls: [call], raw: [{ toolUse: { toolUseId: call.id, name: call.name, input: call.input } }] };
      return;
    }
    const files = (await Promise.all((messages.at(-1)?.files ?? []).map((f) => f.load()))).length;
    let text = `**Respuesta simulada.** No se llamó a ningún proveedor.\n\nRecibí ${last.length} caracteres${files ? ` y ${files} imagen(es) o PDF` : ""} en el turno ${messages.length}:\n\n> ${last.slice(-200).replaceAll("\n", "\n> ")}\n\nLa respuesta real llegará con el mismo formato:\n\n1. Texto en streaming\n2. Listas y **énfasis**\n3. Código\n\n\`\`\`ts\nconst estado = "simulado";\n\`\`\`\n`;
    if (results) text = `Resultado:\n\n${results.map((r) => r.text).join("\n")}\n`;
    if (last.includes("[[lento]]")) text += " palabra".repeat(400);
    if (last.includes("[[web]]")) text = "Tu página:\n\n```html saludo.html\n<!doctype html>\n<html lang=\"es\"><head><title>Saludo</title><link rel=\"stylesheet\" href=\"estilo.css\"></head>\n<body><h1>Hola, Colegio</h1><button onclick=\"document.querySelector('h1').textContent='Cambió'\">Probar</button></body></html>\n```\n\n```css estilo.css\nh1 { color: rgb(15, 92, 92); }\n```\n\n```python calculo.py\ntotal = 1 + 1\nprint(total)\n```\n";
    if (system.includes("```presentacion") && !last.includes("[[")) text = 'Lista la presentación.\n\n```presentacion\n{"titulo":"Presentación simulada","diapositivas":[\n{"tipo":"portada","titulo":"Presentación simulada","subtitulo":"No se llamó a ningún proveedor","notas":"Saludar."},\n{"tipo":"puntos","titulo":"Puntos","puntos":[{"texto":"Primero","detalle":"Con detalle"},"Segundo"]},\n{"tipo":"pregunta","titulo":"¿Cuánto es 1 + 1?","opciones":["Uno","Dos"],"correcta":2,"explicacion":"Uno más uno es dos."},\n{"tipo":"cierre","titulo":"Fin"}\n]}\n```\n';
    let out = "";
    for (const word of text.match(/\s*\S+/g) ?? []) {
      await sleep(this.delayMs, undefined, { signal });
      out += word;
      yield { type: "delta", text: word };
      if (last.includes("[[error]]") && out.length > 40) throw new Error("Fallo simulado del proveedor");
    }
    const input = estimateTokens(system) + messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    yield { type: "usage", usage: { inputTokens: input, outputTokens: estimateTokens(out), cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

/** Cada familia de modelos pide el razonamiento con un campo distinto. */
export function reasoningFields({ style, level }: Reasoning, maxTokens: number): Record<string, string | Record<string, string | number>> | undefined {
  const off = level === "off";
  switch (style) {
    case "effort": return { reasoning_effort: off ? "none" : level };
    case "nova": return { reasoningConfig: off ? { type: "disabled" } : { type: "enabled", maxReasoningEffort: level } };
    case "claude": return off ? { thinking: { type: "disabled" } } : { thinking: { type: "adaptive" }, output_config: { effort: level } };
    case "claude-budget": return off ? undefined : { thinking: { type: "enabled", budget_tokens: Math.max(1024, Math.floor(maxTokens / { low: 8, medium: 4, high: 2 }[level])) } };
    default: throw new Error(`Razonamiento desconocido: ${style}`);
  }
}

interface Block { text?: string; toolUse?: { toolUseId: string; name: string; input: string }; reasoningContent?: { reasoningText?: { text: string; signature?: string }; redactedContent?: Uint8Array } }
/** Reconstruye la respuesta por bloques: para seguir después de una herramienta hay que devolverla completa, con su razonamiento firmado. */
function collect(blocks: Block[], ev: ConverseStreamOutput) {
  const use = ev.contentBlockStart?.start?.toolUse;
  if (use) blocks[ev.contentBlockStart!.contentBlockIndex!] = { toolUse: { toolUseId: use.toolUseId!, name: use.name!, input: "" } };
  const d = ev.contentBlockDelta?.delta, i = ev.contentBlockDelta?.contentBlockIndex ?? 0;
  if (!d) return;
  if (d.text !== undefined) { const b = (blocks[i] ??= { text: "" }); b.text = (b.text ?? "") + d.text; }
  else if (d.toolUse) blocks[i]!.toolUse!.input += d.toolUse.input ?? "";
  else if (d.reasoningContent) {
    const r = d.reasoningContent, b = (blocks[i] ??= { reasoningContent: r.redactedContent ? {} : { reasoningText: { text: "" } } }).reasoningContent!;
    if (r.redactedContent) b.redactedContent = b.redactedContent ? Buffer.concat([b.redactedContent, r.redactedContent]) : r.redactedContent;
    else { const t = (b.reasoningText ??= { text: "" }); t.text += r.text ?? ""; if (r.signature) t.signature = (t.signature ?? "") + r.signature; }
  }
}
const parse = (json: string): any => { try { const v = JSON.parse(json || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } };

/** Con herramientas, Nova escribe su razonamiento entre <thinking> y DeepSeek deja una marca interna: ninguno es parte de la respuesta. */
export class VisibleText {
  #held = ""; #hiding = false;
  add(text: string): string {
    this.#held += text;
    let out = "";
    for (;;) {
      if (this.#hiding) {
        const end = this.#held.indexOf("</thinking>");
        if (end < 0) return out;
        this.#held = this.#held.slice(end + 11).trimStart(); this.#hiding = false;
      }
      const start = this.#held.indexOf("<thinking>");
      if (start < 0) break;
      out += this.#held.slice(0, start); this.#held = this.#held.slice(start); this.#hiding = true;
    }
    // Se retiene un final que podría ser el comienzo de una marca.
    const mark = this.#held.indexOf("<｜"), open = this.#held.lastIndexOf("<");
    const at = mark >= 0 ? mark : open >= 0 && ("<thinking>".startsWith(this.#held.slice(open)) || this.#held.slice(open) === "<") ? open : this.#held.length;
    out += this.#held.slice(0, at); this.#held = this.#held.slice(at);
    return out;
  }
  end(tools: boolean) { const rest = this.#hiding || (tools && this.#held.startsWith("<｜")) ? "" : this.#held; this.#held = ""; return rest; }
}

export class BedrockConverseAdapter implements ProviderAdapter {
  #client: BedrockRuntimeClient;
  constructor(region: string, client?: BedrockRuntimeClient) {
    // Los reintentos del SDK ocurren solo antes de que empiece el stream.
    this.#client = client ?? new BedrockRuntimeClient({ region, maxAttempts: 3 });
  }
  async #content(m: ChatMessage): Promise<ContentBlock[]> {
    if (m.raw) return m.raw as ContentBlock[];
    if (m.results) return m.results.map((r) => ({ toolResult: { toolUseId: r.id, content: [{ text: r.text || "(vacío)" }], ...(r.error && { status: "error" as const }) } }));
    const blocks: ContentBlock[] = [{ text: m.content }];
    for (const [i, f] of (m.files ?? []).entries()) {
      const source = { bytes: await f.load() };
      // Nombre neutro: AWS lo recomienda porque el modelo podría leerlo como instrucción.
      blocks.push(f.kind === "image" ? { image: { format: f.format as ImageFormat, source } } : { document: { format: "pdf", name: `Documento ${i + 1}`, source } });
    }
    return blocks;
  }
  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const messages = await Promise.all(req.messages.map(async (m) => ({ role: m.role, content: await this.#content(m) })));
    // Todo lo anterior al último mensaje se repite igual en el siguiente: ahí va la marca de caché.
    const point = { cachePoint: { type: "default" as const } };
    const asked = req.messages.findIndex((m) => m.raw), fixed = req.cache ? messages[(asked < 0 ? messages.length : asked) - 2] : undefined;
    fixed?.content.push(point);
    const res = await this.#client.send(
      new ConverseStreamCommand({
        modelId: req.providerModelId,
        system: [{ text: req.system }, ...(req.cache && !fixed ? [point] : [])],
        messages,
        inferenceConfig: { maxTokens: req.maxOutputTokens, ...(req.temperature !== undefined && (!req.reasoning || req.reasoning.level === "off") && { temperature: req.temperature }) },
        ...(req.tools?.length && { toolConfig: { tools: req.tools.map((t) => ({ toolSpec: { name: t.name, description: t.description, inputSchema: { json: t.schema as never } } })) } }),
        ...(req.reasoning && { additionalModelRequestFields: reasoningFields(req.reasoning, req.maxOutputTokens) }),
      }),
      { abortSignal: req.signal },
    );
    const blocks: Block[] = [], visible = req.tools?.length ? new VisibleText() : undefined;
    let stop: string | undefined;
    for await (const ev of res.stream ?? []) {
      if (visible) collect(blocks, ev);
      const text = ev.contentBlockDelta?.delta?.text, shown = text && visible ? visible.add(text) : text;
      if (shown) yield { type: "delta", text: shown };
      if (ev.messageStop) {
        stop = ev.messageStop.stopReason;
        const rest = visible?.end(stop === "tool_use");
        if (rest) yield { type: "delta", text: rest };
        if (stop === "max_tokens") yield { type: "truncated" };
      }
      const u = ev.metadata?.usage;
      if (u)
        yield {
          type: "usage",
          usage: { inputTokens: u.inputTokens ?? 0, outputTokens: u.outputTokens ?? 0, cacheReadTokens: u.cacheReadInputTokens ?? 0, cacheWriteTokens: u.cacheWriteInputTokens ?? 0 },
        };
    }
    if (stop === "tool_use") {
      const raw = blocks.filter((b) => b && !(b.text !== undefined && !b.text.trim())).map((b) => (b.toolUse ? { toolUse: { ...b.toolUse, input: parse(b.toolUse.input) } } : b));
      yield { type: "tools", raw, calls: raw.flatMap((b) => (b.toolUse ? [{ id: b.toolUse.toolUseId, name: b.toolUse.name, input: b.toolUse.input as Record<string, unknown> }] : [])) };
    }
  }
}

/** En modo simulado ni siquiera se construye el cliente de AWS. */
export function createAdapters(config: Config): (adapter: string) => ProviderAdapter {
  if (config.INFERENCE_MODE !== "live") {
    const simulated = new SimulatedAdapter(), images = new SimulatedImageAdapter();
    return (name) => (name === "google-image" ? images : simulated);
  }
  const bedrock = new BedrockConverseAdapter(config.AWS_REGION);
  const google = new GoogleImageAdapter(config.GEMINI_API_KEY);
  return (name) => {
    if (name === "bedrock-converse") return bedrock;
    if (name === "google-image") return google;
    throw new Error(`Adaptador desconocido: ${name}`);
  };
}
