import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { GoogleImageAdapter, imageFormat, samplePng, SimulatedImageAdapter } from "../src/gateway/images.ts";
import type { ChatRequest, ProviderAdapter } from "../src/gateway/types.ts";
import { client, makeTenant, msg } from "./helpers.ts";

const COST = 1120 * 30_000;
let seen: ChatRequest[] = [];
const chat: ProviderAdapter = { async *stream(req) { seen.push(req); yield { type: "delta", text: "listo" }; yield { type: "usage", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } };
const simulated = new SimulatedImageAdapter();
const image: ProviderAdapter = { stream(req) { seen.push(req); return simulated.stream(req); } };
let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  app = await buildApp(loadConfig({ DATABASE_URL: process.env.TEST_DATABASE_URL, INFERENCE_MODE: "simulated", FILES_DIR: `${process.env.TEMP ?? "/tmp"}/aiw-test-files`, MAX_OUTPUT_TOKENS: "1000" }),
    { adapterFor: (n) => (n === "google-image" ? image : chat), logger: false });
});
afterAll(() => app.close());

async function start(roles = ["admin"]) {
  const t = await makeTenant(roles);
  const api = await client(app, t.users[0]!.email);
  expect((await api("PATCH", "/admin/models/gemini-image", { enabled: true })).status).toBe(200);
  seen = [];
  const send = async (who: typeof api, id: string, m: object) => {
    const r = await who("POST", `/conversations/${id}/messages`, m);
    if (r.status === 200) await who("GET", `/messages/${r.body.assistantMessageId}/stream`);
    return r;
  };
  return { ...t, api, send };
}
const draw = (text: string, extra: object = {}) => msg(text, { modelId: "gemini-image", ...extra });

it("crea una imagen, la guarda, la cobra y la muestra en creaciones", async () => {
  const { api, send } = await start();
  const id = (await api("POST", "/conversations")).body.id;
  expect((await send(api, id, draw("Un volcán al amanecer", { aspect: "16:9" }))).status).toBe(200);
  expect(seen[0]).toMatchObject({ aspect: "16:9", system: "" });
  const c = (await api("GET", `/conversations/${id}`)).body, m = c.messages[1];
  expect(m).toMatchObject({ status: "complete", model_id: "gemini-image", files: [{ kind: "image", format: "png", name: "un-volcan-al-amanecer.png" }] });
  expect(m.cost_nano).toBeGreaterThanOrEqual(COST);
  expect(m.cost_nano).toBeLessThan(COST * 1.01);
  expect(c.model_id).toBeNull();
  expect((await api("GET", `/files/${m.files[0].id}`)).status).toBe(200);
  expect((await api("GET", "/files?origin=generated&type=image")).body.files).toMatchObject([{ conversation_id: id, name: "un-volcan-al-amanecer.png", own: true }]);
  // Seguir conversando no devuelve la imagen al modelo de texto, que sí sabe dónde se crean.
  expect((await send(api, id, msg("gracias"))).status).toBe(200);
  expect(seen[1]!.messages.flatMap((x) => x.files ?? [])).toHaveLength(0);
  expect(seen[1]!.system).toContain("Crear imagen");
  await send(api, id, draw("Otra"));
  expect(seen[2]!.messages).toMatchObject([{ role: "user", content: "Otra" }]);
});

it("un bloqueo del proveedor se explica y no se cobra", async () => {
  const { api, send } = await start();
  const id = (await api("POST", "/conversations")).body.id;
  await send(api, id, draw("[[bloqueada]]"));
  expect((await api("GET", `/conversations/${id}`)).body.messages[1]).toMatchObject({ status: "error", error: expect.stringContaining("no permitió"), usage_status: "released", files: [] });
});

it("respeta presupuestos y permisos, y no puede ser el predeterminado", async () => {
  const { api, send, users, tenantId } = await start(["admin", "member"]);
  expect((await api("PATCH", "/admin/models/gemini-image", { isDefault: true })).status).toBe(400);
  const member = await client(app, users[1]!.email);
  const id = (await member("POST", "/conversations")).body.id;
  await send(member, id, draw("Un mapa"));
  const own = (await member("GET", `/conversations/${id}`)).body.messages[1];
  expect(own.queries).toBeCloseTo(6.7, 1);
  expect(own).not.toHaveProperty("cost_nano");
  // Las imágenes son privadas: ni el administrador las abre.
  expect((await api("GET", `/files/${own.files[0].id}`)).status).toBe(404);
  await api("PUT", "/admin/budgets", { scope: "tenant", scopeId: tenantId, period: "month", limitNano: COST + 1_000_000 });
  expect((await send(member, id, draw("Otro mapa"))).status).toBe(402);
  await api("PATCH", `/admin/users/${users[1]!.id}`, { allowedModels: ["nova-2-lite"] });
  expect((await member("GET", "/models")).body.map((m: { id: string }) => m.id)).toEqual(["nova-2-lite"]);
  expect((await send(member, id, draw("Otro mapa"))).status).toBe(403);
});

const request: ChatRequest = { providerModelId: "gemini-x", system: "", maxOutputTokens: 1400, signal: new AbortController().signal, aspect: "4:3",
  messages: [{ role: "user", content: "azul", files: [{ kind: "image", format: "png", tokens: 1, load: async () => Buffer.from("abc") }] }] };
const reply = (body: unknown, status = 200) => {
  const sent: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { sent.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  return { sent, run: async (key: string | undefined = "clave") => { const events = []; for await (const e of new GoogleImageAdapter(key, f).stream(request)) events.push(e); return events; } };
};

it("envía a Google la petición sin conservarla y calcula el consumo", async () => {
  const png = samplePng(4, 3);
  const { sent, run } = reply({ status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "image", data: png.toString("base64") }] }],
    usage: { total_input_tokens: 9, total_output_tokens: 1140, total_thought_tokens: 180, output_tokens_by_modality: [{ modality: "image", tokens: 1120 }] } });
  const events = await run();
  expect(events).toEqual([{ type: "usage", usage: { inputTokens: 9, outputTokens: 1130, cacheReadTokens: 0, cacheWriteTokens: 0 } }, { type: "image", bytes: png }, { type: "delta", text: "Imagen creada." }]);
  expect(sent[0]!.url).not.toContain("clave");
  expect(sent[0]!.init.headers).toMatchObject({ "x-goog-api-key": "clave" });
  expect(JSON.parse(sent[0]!.init.body as string)).toEqual({ model: "gemini-x", store: false, generation_config: { thinking_level: "minimal" },
    response_format: { type: "image", mime_type: "image/png", aspect_ratio: "4:3" }, input: [{ type: "image", mime_type: "image/png", data: "YWJj" }, { type: "text", text: "azul" }] });
});

it("traduce los fallos de Google", async () => {
  await expect(reply({ error: { code: "authentication" } }, 401).run()).rejects.toThrow("clave de Google no es válida");
  await expect(reply({ error: { code: "payment_required" } }, 402).run()).rejects.toThrow("facturación");
  await expect(reply({ error: { code: "quota_exceeded" } }, 429).run()).rejects.toThrow("límite de uso");
  await expect(reply({ error: { code: "image_safety" } }, 400).run()).rejects.toThrow("no permitió");
  await expect(reply({ status: "failed", errors: [{ code: "image_safety" }] }).run()).rejects.toThrow("no permitió");
  await expect(reply({ status: "completed", steps: [] }).run()).rejects.toThrow("ninguna imagen");
  await expect(new GoogleImageAdapter(undefined).stream(request)[Symbol.asyncIterator]().next()).rejects.toThrow("Falta la clave");
  expect(imageFormat(samplePng(2, 2))).toBe("png");
});
