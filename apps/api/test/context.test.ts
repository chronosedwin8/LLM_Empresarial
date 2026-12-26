import { afterAll, beforeAll, expect, it } from "vitest";
import { buildContext, chunks, rank, type ContextFile, type Row } from "../src/context.ts";
import { BedrockConverseAdapter } from "../src/gateway/adapters.ts";
import { ceilingNano, type ChatRequest, type ProviderAdapter } from "../src/gateway/types.ts";
import { withScope } from "../src/db.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

const all = { image: true, pdf: true };
let n = 0;
const row = (role: Row["role"], content: string, files: ContextFile[] = []): Row => ({ id: `m${++n}`, seq: n, role, content, files });
const file = (name: string, content: string, extra: Partial<ContextFile> = {}): ContextFile => ({ id: name, name, kind: "text", format: "txt", content, tokens: Math.ceil(content.length / 3) + 20, size_bytes: content.length, deleted: false, ...extra });
const sent = (b: ReturnType<typeof buildContext>) => b.messages.reduce((t, m) => t + m.content.length / 3, 0);
/** Hoja con 3.000 filas: unas 45.000 fichas de texto. */
const sheet = "## Hoja: Compras\n1\tProveedor\tValor\n" + Array.from({ length: 3000 }, (_, i) => `${i + 2}\tProveedor ${i === 1700 ? "Papelería Andina" : `genérico ${i}`}\t${i * 7}`).join("\n");

it("una conversación corta viaja completa", () => {
  const c = buildContext([row("user", "hola"), row("assistant", "¿qué tal?"), row("user", "bien")], "", 0, all);
  expect(c.messages.map((m) => m.content)).toEqual(["hola", "¿qué tal?", "bien"]);
  expect(c.notes).toBe("");
});

it("de un archivo grande ya visto viajan los fragmentos útiles, y completo cuando la pregunta lo exige", () => {
  const big = file("compras.xlsx", sheet);
  const first = [row("user", "Revisa", [big])];
  expect(buildContext(first, "", 0, all).messages[0]!.content).toContain("genérico 2999"); // al adjuntarlo, completo
  const ask = (q: string) => buildContext([...first, row("assistant", "Listo, revisado."), row("user", q)], "", 0, all);
  const c = ask("¿Qué valor tiene Papelería Andina?");
  const last = c.messages.at(-1)!.content;
  expect(last).toContain("1702\tProveedor Papelería Andina\t11900");
  expect(last).toContain("1\tProveedor\tValor"); // encabezados
  expect(c.messages[0]!.content).toContain("[Archivo adjunto: compras.xlsx]");
  expect(sent(c)).toBeLessThan(6500);
  expect(c.full).toBeGreaterThan(20_000);
  expect(ask("¿Cuál es el total de compras?").messages.at(-1)!.content).toContain("genérico 2999");
  expect(ask("gracias").messages.at(-1)!.content.length).toBeLessThan(9000);
});

it("lo resumido no viaja, salvo el resumen y lo relacionado con la pregunta", () => {
  const rows = [row("user", "El contrato con Transportes Sabanilla vence el 14 de marzo."), row("assistant", "Anotado."), row("user", "Otro tema: colores"), row("assistant", "Azul.")];
  const until = n;
  rows.push(row("user", "¿Y el logo?"), row("assistant", "Verde."), row("user", "¿Cuándo vence lo de Sabanilla?"));
  const c = buildContext(rows, "- Hablaron de un contrato", until, all);
  expect(c.notes).toContain("- Hablaron de un contrato");
  expect(c.messages).toHaveLength(3);
  expect(c.messages.at(-1)!.content).toContain("14 de marzo");
  expect(c.messages.at(-1)!.content).not.toContain("colores");
});

it("sin resumen todavía, lo reciente tiene un tope", () => {
  const rows = Array.from({ length: 41 }, (_, i) => row(i % 2 ? "assistant" : "user", `mensaje ${i} ${"x".repeat(6000)}`));
  const c = buildContext(rows, "", 0, all);
  expect(sent(c)).toBeLessThan(27_000);
  expect(c.messages[0]!.role).toBe("user");
  expect(c.messages.at(-1)!.content).toContain("mensaje 40");
});

it("las imágenes siguen en los turnos cercanos o si se mencionan, y solo para modelos que las leen", () => {
  const pic = file("logo.png", "", { kind: "image", format: "png", tokens: 3000 });
  const talk = (turns: number, last: string) => [row("user", "mira", [pic]), row("assistant", "ok"), ...Array.from({ length: turns }, () => [row("user", "sigue"), row("assistant", "ok")]).flat(), row("user", last)];
  const files = (r: Row[], accepts = all) => buildContext(r, "", 0, accepts).messages.at(-1)!.files.length;
  expect(files(talk(0, "¿qué color tiene?"))).toBe(1);
  expect(files(talk(5, "¿qué hora es?"))).toBe(0);
  expect(files(talk(5, "vuelve a la imagen"))).toBe(1);
  expect(files(talk(0, "¿qué color tiene?"), { image: false, pdf: false })).toBe(0);
});

it("omite las versiones de código ya reemplazadas", () => {
  const code = (v: string) => `\`\`\`html pagina.html\n${`<p>${v}</p>\n`.repeat(60)}\`\`\``;
  const c = buildContext([row("user", "página"), row("assistant", code("vieja")), row("user", "cambia"), row("assistant", code("nueva")), row("user", "otra vez")], "", 0, all);
  const text = c.messages.map((m) => m.content).join();
  expect(text).not.toContain("vieja");
  expect(text).toContain("<p>nueva</p>");
});

it("los fragmentos recuerdan su página y la búsqueda ignora tildes y plurales", () => {
  const c = chunks(`## Página 1\n${"relleno ".repeat(200)}\n## Página 2\nLas matrículas cierran en enero.`, 0);
  expect(rank(c, "cierre de la matricula")[0]!.chunk).toMatchObject({ where: "## Página 2" });
});

it("marca la caché antes del último mensaje y reserva el precio de guardarla", async () => {
  let input: any;
  const fake = { send: async (cmd: any) => { input = cmd.input; return { stream: (async function* () {})() }; } };
  const run = async (messages: ChatRequest["messages"]) => { for await (const _ of new BedrockConverseAdapter("us-east-2", fake as never).stream({ providerModelId: "m", system: "s", maxOutputTokens: 9, cache: true, signal: new AbortController().signal, messages })); };
  await run([{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]);
  expect(input.messages[1].content).toEqual([{ text: "b" }, { cachePoint: { type: "default" } }]);
  expect(input.system).toEqual([{ text: "s" }]);
  await run([{ role: "user", content: "a" }]);
  expect(input.system).toEqual([{ text: "s" }, { cachePoint: { type: "default" } }]);
  const price = [{ effective_from: new Date(), min_input_tokens: 0, input_nano: 100, output_nano: 500, cache_read_nano: 10, cache_write_nano: 125 }];
  expect(ceilingNano(price, 10, 1)).toBe(1500);
  expect(ceilingNano(price, 10, 1, true)).toBe(1750);
});

// Con la aplicación
let app: App, seen: ChatRequest[] = [], broken = false;
const adapter: ProviderAdapter = {
  async *stream(req) {
    const summary = req.system.startsWith("Mantienes la memoria");
    if (summary && broken) throw new Error("caído");
    if (!summary) seen.push(req);
    yield { type: "delta", text: summary ? "- La clave del proyecto es ZAFIRO" : `respuesta ${"texto ".repeat(1500)}` };
    yield { type: "usage", usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 } };
  },
};
beforeAll(async () => { app = await makeApp(adapter); });
afterAll(() => app.close());

it("resume en segundo plano, cobra el resumen sin contarlo como consulta y lo rehace al editar", async () => {
  const t = await makeTenant(["admin", "member"]);
  const [admin, user] = [await client(app, t.users[0]!.email), await client(app, t.users[1]!.email)];
  const id = (await user("POST", "/conversations")).body.id;
  const send = async (text: string, extra = {}) => {
    const r = await user("POST", `/conversations/${id}/messages`, msg(text, extra));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await user("GET", `/messages/${r.body.assistantMessageId}/stream`);
    await app.services.runs.idle();
  };
  const state = () => withScope(app.services.pool, { tenantId: t.tenantId, userId: t.users[1]!.id }, async (db) => (await db.query("select summary, summary_seq from conversations where id=$1", [id])).rows[0]);
  broken = true;
  for (let i = 0; i < 6; i++) await send(`pregunta ${i}`);
  expect((await state()).summary).toBe(""); // si el resumen falla, el chat sigue
  broken = false;
  await send("pregunta 6");
  expect((await state()).summary).toContain("ZAFIRO");
  seen = [];
  await send("¿cómo se llama la clave?");
  expect(seen[0]!.system).toContain("ZAFIRO");
  expect(seen[0]!.messages.length).toBeLessThan(10);

  const usage = (await admin("GET", "/usage")).body.total;
  expect(usage).toMatchObject({ requests: 8, input_tokens: 150 * 9 });
  const messages = (await user("GET", `/conversations/${id}`)).body.messages;
  expect(messages).toHaveLength(16);
  expect(messages[1].context).toBeUndefined(); // detalle técnico, solo del administrador
  await send("empezamos de nuevo", { replaceMessageId: messages[0].id });
  expect(await state()).toEqual({ summary: "", summary_seq: 0 });
}, 30_000);
