import { afterAll, beforeAll, expect, it } from "vitest";
import pg from "pg";
import type { ChatRequest } from "../src/gateway/types.ts";
import { addStarter } from "../src/starter.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

let app: App;
const seen: ChatRequest[] = [];
beforeAll(async () => {
  app = await makeApp({ async *stream(r) { seen.push(r); yield { type: "delta", text: "listo" }; yield { type: "usage", usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } });
});
afterAll(() => app.close());
type Api = Awaited<ReturnType<typeof client>>;
async function ask(api: Api, conversationId: string, text: string) {
  const r = await api("POST", `/conversations/${conversationId}/messages`, msg(text));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await api("GET", `/messages/${r.body.assistantMessageId}/stream`);
  return seen.at(-1)!;
}

it("un asistente llega a sus departamentos con instrucciones y documentos, sin saltar permisos", async () => {
  const t = await makeTenant(["admin", "member", "member"]);
  const [admin, inDept, outside] = await Promise.all(t.users.map((u) => client(app, u.email)));
  const dept = (await admin!("POST", "/admin/departments", { name: "Admisiones" })).body.id;
  await admin!("PATCH", `/admin/users/${t.users[1]!.id}`, { departmentIds: [dept] });
  const made = await admin!("POST", "/admin/assistants", { name: "Guía", description: "Orienta", instructions: "Responde SIEMPRE con amabilidad.", modelId: "claude-haiku-5-5", departmentIds: [dept] });
  expect(made.status).toBe(200);
  const path = `/admin/assistants/${made.body.id}`;
  expect((await admin!("POST", "/admin/assistants", { name: "Guía", instructions: "x" })).status).toBe(409);
  expect((await admin!("POST", "/admin/assistants", { name: "Otra", instructions: "x", modelId: "inventado" })).status).toBe(400);

  const cookies = { aiw_session: (await app.inject({ method: "POST", url: "/api/login", payload: { email: t.users[0]!.email, password: "clave-de-prueba-123" } })).cookies[0]!.value };
  const add = (name: string, payload: Buffer) => app.inject({ method: "POST", url: `/api${path}/files?name=${name}`, cookies, headers: { "content-type": "application/octet-stream" }, payload });
  expect((await add("horario.txt", Buffer.from("El horario de atención es de 7:15 a 15:00."))).statusCode).toBe(200);
  const manual = Array.from({ length: 900 }, (_, i) => `Artículo ${i}. Disposición general número ${i} sobre asuntos varios del reglamento.`);
  manual[500] = "Artículo 500. El uniforme de gala lleva corbata zafiro.";
  expect((await add("manual.txt", Buffer.from(manual.join("\n")))).statusCode).toBe(200);
  expect((await add("logo.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))).statusCode).toBe(400);

  const listed = (await inDept!("GET", "/assistants")).body;
  expect(listed).toEqual([{ id: made.body.id, name: "Guía", description: "Orienta", area: "", icon: "chat", outputs: [], model_id: "claude-haiku-5-5" }]); // sin instrucciones
  expect((await outside!("GET", "/assistants")).body).toEqual([]);
  expect((await outside!("POST", "/conversations", { assistantId: made.body.id })).status).toBe(404);

  const conv = (await inDept!("POST", "/conversations", { assistantId: made.body.id })).body.id;
  // El modelo sugerido no concede permiso para usarlo.
  expect((await inDept!("POST", `/conversations/${conv}/messages`, msg("hola", { modelId: "claude-haiku-5-5" }))).status).toBe(403);
  const first = await ask(inDept!, conv, "¿Cómo es el uniforme de gala?");
  expect(first.system).toContain("Responde SIEMPRE con amabilidad.");
  expect(first.system).toContain("7:15 a 15:00");
  expect(first.messages.at(-1)!.content).toContain("corbata zafiro");
  expect(first.messages.at(-1)!.content.length).toBeLessThan(20_000);
  expect((await ask(inDept!, conv, "Gracias")).messages.at(-1)!.content).not.toContain("Artículo");
  expect((await inDept!("GET", `/conversations/${conv}`)).body.assistant).toEqual({ id: made.body.id, name: "Guía", available: true });

  // Al retirarlo, la conversación continúa sin sus instrucciones.
  await admin!("PATCH", path, { active: false });
  expect((await inDept!("GET", `/conversations/${conv}`)).body.assistant.available).toBe(false);
  expect((await ask(inDept!, conv, "¿Sigues ahí?")).system).not.toContain("amabilidad");
  expect((await admin!("DELETE", path)).status).toBe(204);
  expect((await inDept!("GET", `/conversations/${conv}`)).body).toMatchObject({ assistant: null, messages: expect.any(Array) });
});

it("cada quien tiene sus plantillas; solo la administración publica", async () => {
  const t = await makeTenant(["admin", "member", "member"]);
  const [admin, ana, luis] = await Promise.all(t.users.map((u) => client(app, u.email)));
  const dept = (await admin!("POST", "/admin/departments", { name: "Primaria" })).body.id;
  await admin!("PATCH", `/admin/users/${t.users[1]!.id}`, { departmentIds: [dept] });
  const own = (await ana!("POST", "/templates", { title: "Mía", content: "Hola {{nombre}}" })).body.id;
  expect((await ana!("POST", "/templates", { title: "X", content: "x", published: true })).status).toBe(403);
  expect((await ana!("PATCH", `/templates/${own}`, { published: true })).status).toBe(403);
  const all = (await admin!("POST", "/templates", { title: "Circular", content: "Para {{grado}}", published: true })).body.id;
  const some = (await admin!("POST", "/templates", { title: "Boletín", content: "x", published: true, departmentId: dept })).body.id;
  const titles = async (api: Api) => (await api("GET", "/templates")).body.map((x: any) => [x.title, x.editable]);
  expect(await titles(ana!)).toEqual([["Boletín", false], ["Circular", false], ["Mía", true]]);
  expect(await titles(luis!)).toEqual([["Circular", false]]);
  expect(await titles(admin!)).toEqual([["Boletín", true], ["Circular", true]]); // no ve la personal
  for (const api of [admin!, luis!]) expect((await api("PATCH", `/templates/${own}`, { title: "ajena" })).status).toBe(404);
  expect((await ana!("DELETE", `/templates/${all}`)).status).toBe(404);
  expect((await ana!("PATCH", `/templates/${own}`, { title: "Mía 2" })).status).toBe(200);
  expect((await admin!("DELETE", `/templates/${some}`)).status).toBe(204);
  expect(await titles(ana!)).toEqual([["Circular", false], ["Mía 2", true]]);
});

it("el contenido inicial se agrega una sola vez", async () => {
  const t = await makeTenant(["root"]), db = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  await db.connect();
  try {
    await db.query("select set_config('app.tenant_id',$1,false), set_config('app.user_id',$2,false)", [t.tenantId, t.users[0]!.id]);
    expect(await addStarter(db, t.tenantId, t.users[0]!.id)).toBe(24);
    expect(await addStarter(db, t.tenantId, t.users[0]!.id)).toBe(0);
  } finally { await db.end(); }
  const api = await client(app, t.users[0]!.email);
  expect((await api("GET", "/templates")).body).toHaveLength(11);
  const list = (await api("GET", "/assistants")).body;
  expect(list).toHaveLength(13);
  const legal = list.find((a: any) => a.name === "Jurídico y Contractual");
  expect(legal).toMatchObject({ area: "Jurídica", icon: "scale", outputs: expect.arrayContaining(["Matriz de obligaciones y vencimientos"]) });
  // Las instrucciones y el documento de referencia viajan completos, y el estilo se respeta.
  for (const a of list.filter((x: any) => x.area)) {
    const id = (await api("POST", "/conversations", { assistantId: a.id })).body.id, r = await ask(api, id, "Hola");
    expect(r.system, a.name).toMatch(/ROL\n[^]*LÍMITES[^]*<archivo nombre=/);
    expect(r.temperature, a.name).toBe({ Comunicaciones: 0.8, Finanzas: 0.2, Compras: 0.2, "Jurídica": 0.2, "Tecnología": 0.2, "Datos y BI": 0.2 }[a.area as string]);
  }
});
