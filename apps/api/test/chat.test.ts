import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withScope } from "../src/db.ts";
import { costNano, type ProviderAdapter } from "../src/gateway/types.ts";
import { joinPart, trimPartial } from "../src/runs.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

/** Proveedor controlado por la prueba. */
const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 };
let calls = 0, lastMax = 0;
const levels: (string | undefined)[] = [];
const adapter: ProviderAdapter = {
  async *stream({ messages, signal, maxOutputTokens, reasoning }) {
    calls++; lastMax = maxOutputTokens; levels.push(reasoning?.level);
    const text = messages.at(-1)!.content;
    if (text.includes("falla-ya")) throw new Error("sin servicio");
    const first = messages[0]!.content;
    if (first.includes("solo-razona") && maxOutputTokens < 8000) { yield { type: "truncated" }; yield { type: "usage", usage }; return; }
    if (first.includes("agota-razonando") && reasoning?.level !== "off") { yield { type: "truncated" }; yield { type: "usage", usage }; return; }
    if (first.includes("muy-larga")) {
      const parts = ["Mira:\n\n```html a.html\n<h1>uno</h1>\n<p>medi", "```html\n<h1>uno</h1>\n<p>medio</p>\n<b>fi", "<b>fin</b>\n```\nListo."];
      const n = messages.length === 1 ? 0 : messages.at(-2)!.content.includes("medio") ? 2 : 1;
      if (n) expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
      for (const c of parts[n]!) yield { type: "delta", text: c };
      if (n < 2) yield { type: "truncated" };
      yield { type: "usage", usage };
      return;
    }
    yield { type: "delta", text: `eco(${messages.length}): ` };
    if (text.includes("espera")) await new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
    if (text.includes("falla-luego")) throw new Error("corte");
    yield { type: "delta", text };
    yield { type: "usage", usage };
  },
};
let app: App;
beforeAll(async () => { app = await makeApp(adapter); });
afterAll(() => app.close());

async function start() {
  const t = await makeTenant();
  const api = await client(app, t.users[0]!.email);
  const conv = async () => (await api("POST", "/conversations")).body.id as string;
  const ledger = () => withScope(app.services.pool, { tenantId: t.tenantId }, async (db) => (await db.query("select * from usage_ledger order by created_at")).rows);
  const send = async (id: string, m: object) => {
    const r = await api("POST", `/conversations/${id}/messages`, m);
    if (r.status === 200) await api("GET", `/messages/${r.body.assistantMessageId}/stream`);
    return r;
  };
  return { ...t, api, conv, ledger, send };
}

it("calcula el costo por tramo sobre la entrada total, incluida la caché", () => {
  const d = new Date();
  const tiers = [
    { effective_from: d, min_input_tokens: 0, input_nano: 2000, output_nano: 10000, cache_read_nano: 100, cache_write_nano: 2500 },
    { effective_from: d, min_input_tokens: 272001, input_nano: 4000, output_nano: 15000, cache_read_nano: 200, cache_write_nano: 5000 },
  ];
  const u = (inputTokens: number, cacheReadTokens = 0) => ({ inputTokens, outputTokens: 1000, cacheReadTokens, cacheWriteTokens: 0 });
  expect(costNano(tiers, u(272_000))).toBe(272_000 * 2000 + 1000 * 10000);
  expect(costNano(tiers, u(272_001))).toBe(272_001 * 4000 + 1000 * 15000);
  expect(costNano(tiers, u(72_001, 200_000))).toBe(72_001 * 4000 + 200_000 * 200 + 1000 * 15000);
  // Escenario del documento: 300M de entrada y 60M de salida = USD 1.200
  expect(300e6 * 2000 + 60e6 * 10000).toBe(1200e9);
});

it("conversa, cobra el consumo real, regenera y edita", async () => {
  const { api, conv, send, ledger } = await start();
  const id = await conv();
  await send(id, msg("primero"));
  await send(id, msg("segundo"));
  let c = (await api("GET", `/conversations/${id}`)).body;
  expect(c.title).toBe("primero");
  expect(c.messages.map((m: any) => m.content)).toEqual(["primero", "eco(1): primero", "segundo", "eco(3): segundo"]);
  expect(c.messages[1]).toMatchObject({ status: "complete", cost_nano: 100 * 300 + 10 * 2500, estimated: false });

  await send(id, msg(undefined, { replaceMessageId: c.messages[3].id }));
  c = (await api("GET", `/conversations/${id}`)).body;
  expect(c.messages).toHaveLength(4);
  await send(id, msg("editado", { replaceMessageId: c.messages[0].id }));
  c = (await api("GET", `/conversations/${id}`)).body;
  expect(c.messages.map((m: any) => m.content)).toEqual(["editado", "eco(1): editado"]);
  expect((await ledger()).filter((l) => l.status === "settled")).toHaveLength(4);
  expect((await api("GET", "/conversations?q=EDITADO")).body).toHaveLength(1);
  expect((await api("GET", "/conversations?q=segundo")).body).toHaveLength(0);
});

it("20 solicitudes simultáneas con saldo para 5: solo 5 se ejecutan", async () => {
  const { api, conv, ledger, tenantId } = await start();
  const probe = await conv();
  await api("POST", `/conversations/${probe}/messages`, msg("espera"));
  const each = (await ledger())[0].reserved_nano;
  const ids = await Promise.all(Array.from({ length: 20 }, conv));
  await api("PUT", "/admin/budgets", { scope: "tenant", period: "month", limitNano: each * 6 });
  const before = calls;
  const res = await Promise.all(ids.map((id) => api("POST", `/conversations/${id}/messages`, msg("espera"))));
  expect(res.filter((r) => r.status === 200)).toHaveLength(5);
  expect(res.filter((r) => r.status === 402)).toHaveLength(15);
  expect(calls - before).toBe(5);
  const rejected = ids[res.findIndex((r) => r.status === 402)]!;
  expect((await api("GET", `/conversations/${rejected}`)).body.messages).toEqual([]);
  await Promise.all(res.filter((r) => r.status === 200).map((r) => api("POST", `/messages/${r.body.assistantMessageId}/stop`)));
  const rows = await ledger();
  expect(rows).toHaveLength(6);
  expect(rows.filter((l) => l.status === "reserved")).toHaveLength(1);
  const budget = (await api("GET", "/usage")).body.budgets.find((b: any) => b.scope_id === tenantId);
  expect(budget.spent_nano).toBe(rows.reduce((n, l) => n + (l.status === "reserved" ? l.reserved_nano : l.cost_nano), 0));
});

it("aplica los presupuestos de usuario y el máximo por mensaje", async () => {
  const { api, conv, users } = await start();
  const id = await conv();
  await api("PUT", "/admin/budgets", { scope: "user", scopeId: users[0]!.id, period: "day", limitNano: 1 });
  expect((await api("POST", `/conversations/${id}/messages`, msg("x"))).body.error.code).toBe("budget_exceeded");
  const b = (await api("GET", "/usage")).body.budgets[0];
  expect((await api("DELETE", `/admin/budgets/${b.id}`)).status).toBe(204);
  await api("PATCH", "/admin/settings", { maxRequestNano: 1 });
  expect((await api("POST", `/conversations/${id}/messages`, msg("x"))).body.error.code).toBe("request_limit");
});

it("repetir la clave de idempotencia no ejecuta ni cobra dos veces", async () => {
  const { api, conv, ledger } = await start();
  const id = await conv();
  const m = msg("una vez");
  const before = calls;
  const rs = await Promise.all([1, 2, 3].map(() => api("POST", `/conversations/${id}/messages`, m)));
  expect(new Set(rs.map((r) => r.body.assistantMessageId)).size).toBe(1);
  await api("GET", `/messages/${rs[0]!.body.assistantMessageId}/stream`);
  expect(calls - before).toBe(1);
  expect(await ledger()).toHaveLength(1);
});

it("detener cobra lo estimado; fallar antes de responder no cobra; fallar a mitad sí", async () => {
  const { api, conv, ledger, send } = await start();
  const stopId = await conv();
  const r = await api("POST", `/conversations/${stopId}/messages`, msg("espera"));
  expect((await api("POST", `/conversations/${stopId}/messages`, msg("otra"))).status).toBe(409);
  expect((await api("POST", `/messages/${r.body.assistantMessageId}/stop`)).body.stopped).toBe(true);
  expect((await api("GET", `/conversations/${stopId}`)).body.messages[1]).toMatchObject({ status: "stopped", content: "eco(1): ", estimated: true });
  const [now, later] = [await conv(), await conv()];
  await send(now, msg("falla-ya"));
  await send(later, msg("falla-luego"));
  expect((await api("GET", `/conversations/${now}`)).body.messages[1]).toMatchObject({ status: "error", usage_status: "released", cost_nano: 0 });
  expect((await api("GET", `/conversations/${later}`)).body.messages[1]).toMatchObject({ status: "error", content: "eco(1): ", usage_status: "settled", estimated: true });
  expect((await ledger()).map((l) => l.status)).toEqual(["settled", "released", "settled"]);
  // Tras un fallo se puede editar y continuar.
  await send(now, msg("sigue", { replaceMessageId: (await api("GET", `/conversations/${now}`)).body.messages[0].id }));
  expect((await api("GET", `/conversations/${now}`)).body.messages.at(-1).status).toBe("complete");
});

it("perder la conexión no interrumpe la respuesta y se puede retomar", async () => {
  const { api, conv } = await start();
  const id = await conv();
  const r = await api("POST", `/conversations/${id}/messages`, msg("sin oyentes"));
  const body = (await api("GET", `/messages/${r.body.assistantMessageId}/stream`)).body as string;
  expect(body).toContain("event: done");
  expect((await api("GET", `/conversations/${id}`)).body.messages[1]).toMatchObject({ status: "complete", content: "eco(1): sin oyentes" });
});

it("borrar una conversación en curso conserva el consumo", async () => {
  const { api, conv, ledger } = await start();
  const id = await conv();
  await api("POST", `/conversations/${id}/messages`, msg("espera"));
  expect((await api("DELETE", `/conversations/${id}`)).status).toBe(204);
  expect((await ledger())[0]).toMatchObject({ status: "settled", estimated: true });
});

it("concilia reservas huérfanas tras una caída", async () => {
  const { conv, tenantId, users, ledger, api } = await start();
  const id = await conv();
  await withScope(app.services.pool, { tenantId, userId: users[0]!.id }, async (db) => {
    const m = (await db.query("insert into messages (tenant_id,conversation_id,role,status,content) values ($1,$2,'assistant','streaming','parcial') returning id", [tenantId, id])).rows[0].id;
    await db.query(
      `insert into usage_ledger (tenant_id,user_id,conversation_id,message_id,idempotency_key,model_id,price_effective_from,simulated,reserved_nano,created_at)
       values ($1,$2,$3,$4,$5,'nova-2-lite','2026-12-25T00:00:00Z',true,999999, now() - interval '10 minutes')`, [tenantId, users[0]!.id, id, m, randomUUID()]);
  });
  await app.services.runs.sweep();
  expect((await ledger())[0]).toMatchObject({ status: "settled", estimated: true, cost_nano: 3 * 2750 });
  expect((await api("GET", `/conversations/${id}`)).body.messages[0].status).toBe("error");
});

it("una respuesta más larga que el máximo continúa sola, sin cortes ni repeticiones", async () => {
  const { api, conv, send, ledger } = await start();
  const id = await conv();
  await send(id, msg("muy-larga"));
  const m = (await api("GET", `/conversations/${id}`)).body.messages[1];
  expect(m).toMatchObject({ status: "complete", content: "Mira:\n\n```html a.html\n<h1>uno</h1>\n<p>medio</p>\n<b>fin</b>\n```\nListo.", cost_nano: 3 * (100 * 300 + 10 * 2500), output_tokens: 30 });
  expect(await ledger()).toHaveLength(1);
});

it("si el presupuesto no alcanza para continuar, conserva lo escrito y lo explica", async () => {
  const { api, conv, send, ledger, tenantId } = await start();
  const id = await conv();
  const probe = await conv();
  await send(probe, msg("hola"));
  const { reserved_nano, cost_nano } = (await ledger())[0];
  await api("PUT", "/admin/budgets", { scope: "tenant", scopeId: tenantId, period: "month", limitNano: cost_nano + reserved_nano + 20_000 });
  await send(id, msg("muy-larga"));
  const m = (await api("GET", `/conversations/${id}`)).body.messages[1];
  expect(m).toMatchObject({ status: "error", content: "Mira:\n\n```html a.html\n<h1>uno</h1>\n\n```", error: expect.stringContaining("presupuesto mensual"), usage_status: "settled", cost_nano: 55_000 });
});

it("un modelo que gasta todo razonando recibe más margen hasta responder", async () => {
  const { api, conv, send } = await start();
  await api("PATCH", "/admin/models/ergo-1-0", { enabled: true });
  const id = await conv();
  await send(id, msg("hola"));
  expect(lastMax).toBe(1000);
  await send(id, msg("sigue", { modelId: "ergo-1-0" }));
  expect(lastMax).toBe(4000);
  const other = await conv();
  await send(other, msg("solo-razona", { modelId: "ergo-1-0" }));
  expect(lastMax).toBe(8000);
  expect((await api("GET", `/conversations/${other}`)).body.messages.at(-1)).toMatchObject({ status: "complete", content: "eco(1): solo-razona" });
});

it("la persona elige el razonamiento y, si agota el margen, se responde con el mínimo", async () => {
  const { api, conv, send } = await start();
  const id = await conv();
  levels.length = 0;
  await send(id, msg("hola"));
  await send(id, msg("hola", { reasoning: "medium" }));
  expect(levels).toEqual(["off", "medium"]);
  expect(lastMax).toBe(3000);
  expect((await send(id, msg("hola", { reasoning: "high" }))).status).toBe(400);
  const other = await conv();
  await send(other, msg("agota-razonando", { reasoning: "medium" }));
  expect(levels.slice(2)).toEqual(["medium", "off"]);
  expect((await api("GET", `/conversations/${other}`)).body.messages.at(-1)).toMatchObject({ status: "complete", content: "eco(1): agota-razonando" });
});

it("el margen para razonar respeta el costo máximo por mensaje", async () => {
  const { api, conv, send } = await start();
  await api("PATCH", "/admin/settings", { maxRequestNano: 12_000_000 });
  await send(await conv(), msg("hola", { reasoning: "medium" }));
  expect(lastMax).toBeGreaterThan(2000);
  expect(lastMax).toBeLessThan(2400);
});

it("une tramos por líneas completas", () => {
  expect(trimPartial("a\nb\nmedia")).toBe("a\nb\n");
  expect(trimPartial("x".repeat(900))).toHaveLength(900);
  expect(joinPart("```js\nconst a = 1;\n", "```js\nconst b = 2;")).toBe("const b = 2;");
  expect(joinPart("uno dos tres cuatro\n", "uno dos tres cuatro\ncinco")).toBe("cinco");
});
