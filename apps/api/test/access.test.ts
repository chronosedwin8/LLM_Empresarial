import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { client, makeApp, makeTenant, msg, PASSWORD, type App } from "./helpers.ts";

let app: App;
beforeAll(async () => { app = await makeApp(); });
afterAll(() => app.close());
const id = "00000000-0000-4000-8000-000000000000";

it("toda ruta de administración rechaza a miembros, responsables y anónimos", async () => {
  const t = await makeTenant(["root", "manager", "member"]);
  const routes = [
    ["GET", "/users"], ["PATCH", `/users/${id}`], ["POST", "/invitations"], ["DELETE", `/invitations/${id}`],
    ["GET", "/departments"], ["POST", "/departments"], ["PATCH", `/departments/${id}`], ["DELETE", `/departments/${id}`],
    ["GET", "/models"], ["PATCH", "/models/x"], ["POST", "/models/x/test"], ["GET", "/settings"], ["PATCH", "/settings"],
    ["PUT", "/budgets"], ["DELETE", `/budgets/${id}`], ["GET", "/audit"], ["GET", "/stats"],
    ["GET", "/privacy"], ["PUT", "/privacy"], ["POST", "/privacy/test"], ["GET", "/assistants"], ["POST", "/assistants"], ["PATCH", `/assistants/${id}`], ["DELETE", `/assistants/${id}`], ["POST", `/assistants/${id}/files`], ["DELETE", `/assistants/${id}/files/${id}`],
  ] as const;
  for (const u of t.users.slice(1)) {
    const api = await client(app, u.email);
    for (const [m, r] of routes) expect((await api(m, `/admin${r}`, m === "GET" || m === "DELETE" ? undefined : {})).status, `${m} ${r}`).toBe(403);
  }
  for (const [method, r] of routes) expect((await app.inject({ method, url: `/api/admin${r}` })).statusCode).toBe(401);
  for (const url of ["/api/me", "/api/conversations", "/api/usage", "/api/models"]) expect((await app.inject({ url })).statusCode).toBe(401);
});

it("invitar, aceptar una sola vez, desactivar y perder la sesión", async () => {
  const t = await makeTenant();
  const admin = await client(app, t.users[0]!.email);
  const dept = (await admin("POST", "/admin/departments", { name: "Compras" })).body;
  expect((await admin("POST", "/admin/departments", { name: "Compras" })).status).toBe(409);
  const email = `nuevo-${t.tenantId}@prueba.local`;
  const { url } = (await admin("POST", "/admin/invitations", { email, role: "manager", departmentId: dept.id })).body;
  const token = url.split("/").pop();
  expect((await app.inject({ url: `/api/invite/${token}` })).json()).toEqual({ email });
  const accept = () => app.inject({ method: "POST", url: `/api/invite/${token}`, payload: { name: "Nueva", password: PASSWORD } });
  expect((await accept()).statusCode).toBe(200);
  expect((await accept()).statusCode).toBe(404);
  const user = await client(app, email);
  const me = (await user("GET", "/me")).body;
  expect(me).toMatchObject({ role: "manager", departmentIds: [dept.id], simulated: true });
  expect(me.tokenHash).toBeUndefined();
  expect((await admin("PATCH", `/admin/users/${t.users[0]!.id}`, { role: "member" })).status).toBe(400);
  await admin("PATCH", `/admin/users/${me.userId}`, { disabled: true });
  expect((await user("GET", "/me")).status).toBe(401);
  await expect(client(app, email)).rejects.toThrow("bad_credentials");
});

it("el consumo visible depende del rol", async () => {
  const t = await makeTenant(["root", "manager", "member", "member"]);
  const [admin, manager, inDept, outside] = await Promise.all(t.users.map((u) => client(app, u.email)));
  const dept = (await admin!("POST", "/admin/departments", { name: "Marketing" })).body;
  for (const u of [t.users[1]!, t.users[2]!]) await admin!("PATCH", `/admin/users/${u.id}`, { departmentIds: [dept.id] });
  for (const api of [admin!, inDept!, outside!]) {
    const c = (await api("POST", "/conversations")).body;
    const r = await api("POST", `/conversations/${c.id}/messages`, msg("hola"));
    await api("GET", `/messages/${r.body.assistantMessageId}/stream`);
  }
  const seen = async (api: typeof admin) => (await api!("GET", "/usage")).body.total.requests;
  expect([await seen(admin), await seen(manager), await seen(inDept), await seen(outside)]).toEqual([3, 1, 1, 1]);
  // Solo el administrador recibe dólares o tokens; los demás, consultas de referencia.
  await admin!("PUT", "/admin/budgets", { scope: "user", scopeId: t.users[2]!.id, period: "month", limitNano: 5e9 });
  const conv = (await inDept!("GET", "/conversations")).body[0].id;
  const seenBy = async (api: typeof admin) => JSON.stringify([(await api!("GET", "/usage")).body, (await api!("GET", "/models")).body, (await api!("GET", "/me")).body]);
  const message = (await inDept!("GET", `/conversations/${conv}`)).body.messages[1];
  const stream = (await inDept!("GET", `/messages/${message.id}/stream`)).body;
  for (const text of [await seenBy(manager), await seenBy(inDept), JSON.stringify(message), stream]) expect(text).not.toMatch(/nano|_tokens|usd/i);
  expect(stream).toContain('"queries"');
  expect(message.queries).toBeGreaterThan(0);
  expect((await inDept!("GET", "/usage")).body.budgets).toEqual([expect.objectContaining({ limit_queries: 1000, spent_queries: message.queries })]);
  expect((await admin!("GET", "/usage")).body.total.cost_nano).toBeGreaterThan(0);
});

it("solo se usan modelos habilitados y con precio", async () => {
  const t = await makeTenant();
  const api = await client(app, t.users[0]!.email);
  const c = (await api("POST", "/conversations")).body;
  const send = (modelId: string) => api("POST", `/conversations/${c.id}/messages`, msg("hola", { modelId }));
  expect((await send("gpt-6-2-sol")).status).toBe(403);
  const owner = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  await owner.connect();
  await owner.query("insert into models (id,provider,adapter,provider_model_id,display_name,context_window,max_output_tokens) values ('sin-precio','x','bedrock-converse','x','Sin precio',1000,100) on conflict do nothing");
  await owner.end();
  expect((await api("PATCH", "/admin/models/sin-precio", { enabled: true })).body.error.code).toBe("no_price");
  expect((await api("PATCH", "/admin/models/nova-2-lite", { enabled: false })).body.error.code).toBe("is_default");
  expect((await api("PATCH", "/admin/models/gpt-6-2-sol", { isDefault: true })).status).toBe(200);
  expect((await api("GET", "/models")).body.map((m: any) => [m.id, m.is_default])).toEqual([["gpt-6-2-sol", true], ["nova-2-lite", false]]);
  expect((await send("gpt-6-2-sol")).status).toBe(200);
});

it("bloquea fuerza bruta y orígenes ajenos", async () => {
  const t = await makeTenant();
  const login = (password: string, headers = {}) => app.inject({ method: "POST", url: "/api/login", headers, payload: { email: t.users[0]!.email, password } });
  expect((await login(PASSWORD, { origin: "https://malicioso.example" })).statusCode).toBe(403);
  for (let i = 0; i < 8; i++) expect((await login("mala")).statusCode).toBe(401);
  expect((await login(PASSWORD)).statusCode).toBe(429);
});

it("en modo real solo se habilita un modelo que responde, y la comprobación se cobra", async () => {
  const denied = Object.assign(new Error("x is not available for this account."), { name: "AccessDeniedException" });
  let open = false;
  const live = await makeApp({
    async *stream() {
      if (!open) throw denied;
      yield { type: "delta", text: "hola" };
      yield { type: "usage", usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } };
    },
  }, "live");
  try {
    const t = await makeTenant();
    const api = await client(live, t.users[0]!.email);
    const path = "/admin/models/claude-haiku-5-5";
    const row = async () => (await api("GET", "/admin/models")).body.find((m: any) => m.id === "claude-haiku-5-5");
    expect((await api("PATCH", path, { enabled: true })).body.error).toEqual({ code: "model_unreachable", message: "La cuenta de AWS todavía no tiene acceso a este modelo." });
    expect(await row()).toMatchObject({ enabled: false, test_error: expect.any(String) });
    expect((await api("GET", "/usage")).body.total.cost_nano).toBe(0);
    open = true;
    expect((await api("PATCH", path, { enabled: true })).status).toBe(200);
    expect(await row()).toMatchObject({ enabled: true, test_error: null });
    expect((await api("GET", "/usage")).body.total.cost_nano).toBe(10 * 100 + 2 * 500);
    // Si después deja de responder, desaparece del chat aunque siga habilitado.
    open = false;
    expect((await api("POST", `${path}/test`)).body.ok).toBe(false);
    expect((await api("GET", "/models")).body.map((m: any) => m.id)).toEqual(["nova-2-lite"]);
  } finally { await live.close(); }
});
