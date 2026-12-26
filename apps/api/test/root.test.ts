import { afterAll, beforeAll, expect, it } from "vitest";
import { client, makeApp, makeTenant, msg, PASSWORD, type App } from "./helpers.ts";

let app: App;
beforeAll(async () => { app = await makeApp(); });
afterAll(() => app.close());
const ask = async (api: Awaited<ReturnType<typeof client>>) => {
  const c = (await api("POST", "/conversations")).body;
  const r = await api("POST", `/conversations/${c.id}/messages`, msg("hola"));
  const stream = (await api("GET", `/messages/${r.body.assistantMessageId}/stream`)).body as string;
  return { stream, message: (await api("GET", `/conversations/${c.id}`)).body.messages[1] };
};

it("un administrador administra en consultas y nunca recibe dólares, tarifas ni tokens", async () => {
  const t = await makeTenant(["root", "admin", "member"]);
  const [root, admin, member] = await Promise.all(t.users.map((u) => client(app, u.email)));
  await ask(member!);
  const own = await ask(admin!);
  expect(own.message.queries).toBeGreaterThan(0);
  expect(own.stream + JSON.stringify(own.message)).not.toMatch(/nano|_tokens|usd/i);

  const dept = (await admin!("POST", "/admin/departments", { name: "Compras" })).body.id;
  // Mil consultas valen USD 5: el administrador escribe y lee consultas, Root ve el importe.
  expect((await admin!("PATCH", `/admin/departments/${dept}`, { monthLimitNano: 1000e9 })).status).toBe(200);
  expect((await admin!("PUT", "/admin/budgets", { scope: "user", scopeId: t.users[2]!.id, period: "month", limitNano: 200e9 })).status).toBe(200);
  const limits = async (api: typeof root) => [
    (await api!("GET", "/admin/departments")).body[0].month_limit_nano,
    (await api!("GET", "/admin/users")).body.users.find((u: any) => u.id === t.users[2]!.id).month_limit_nano,
  ];
  expect(await limits(admin)).toEqual([1000e9, 200e9]);
  expect(await limits(root)).toEqual([5e9, 1e9]);

  const cost = (await root!("GET", "/usage")).body.total.cost_nano, seen = (await admin!("GET", "/usage")).body;
  expect(cost).toBeGreaterThan(0);
  expect(seen.total.requests).toBe(2);
  expect(seen.total.cost_nano).toBe(Math.round((cost / 5_000_000) * 1e9));
  const day = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const pages = ["/me", "/models", "/usage", "/admin/users", "/admin/departments", "/admin/models", "/admin/settings", "/admin/audit", `/admin/stats?from=${from}&to=${day}`];
  for (const url of pages) {
    const { status, body } = await admin!("GET", url), text = JSON.stringify(body);
    expect(status, url).toBe(200);
    expect(text, url).not.toMatch(/usd|input_nano|output_nano|_tokens"|provider_model_id|limitNano|LimitNano/i);
    expect(text, url).not.toMatch(new RegExp(`:${cost}\\b`));
    for (const m of text.matchAll(/"(?:queryNano|query_nano)":(\d+)/g)) expect(m[1]).toBe("1000000000");
  }
  expect((await root!("GET", "/me")).body.queryNano).toBe(5_000_000);
  expect((await root!("GET", "/admin/models")).body[0].prices[0].input_nano).toBeGreaterThan(0);
});

it("Root y los administradores crean administradores; nadie más toca a Root ni los topes generales", async () => {
  const t = await makeTenant(["root", "admin", "manager", "member"]), rootId = t.users[0]!.id;
  const [root, admin, manager] = await Promise.all(t.users.map((u) => client(app, u.email)));
  for (const [i, api] of [root!, admin!].entries()) {
    expect((await api("POST", "/admin/invitations", { email: `${i}-${t.tenantId}@x.local`, role: "admin" })).status).toBeLessThan(300);
    expect((await api("PATCH", `/admin/users/${t.users[3]!.id}`, { role: i ? "member" : "admin" })).status).toBe(200);
    expect((await api("POST", "/admin/invitations", { email: `r-${t.tenantId}@x.local`, role: "root" })).status).toBe(400);
    expect((await api("PATCH", `/admin/users/${t.users[3]!.id}`, { role: "root" })).status).toBe(400);
  }
  expect((await manager!("POST", "/admin/invitations", { email: `m-${t.tenantId}@x.local`, role: "admin" })).status).toBe(403);
  for (const change of [{ role: "member" }, { disabled: true }, { monthLimitNano: 0 }, { allowedModels: [] }])
    expect((await admin!("PATCH", `/admin/users/${rootId}`, change)).body.error.code).toBe("root_only");
  const cap = { scope: "tenant", period: "month", limitNano: 1e12 };
  expect((await admin!("PUT", "/admin/budgets", cap)).status).toBe(403);
  expect((await admin!("PUT", "/admin/budgets", { ...cap, scope: "user", scopeId: rootId })).status).toBe(403);
  expect((await root!("PUT", "/admin/budgets", cap)).status).toBe(200);
  const budget = (await admin!("GET", "/usage")).body.budgets[0];
  expect((await admin!("DELETE", `/admin/budgets/${budget.id}`)).status).toBe(403);
  for (const change of [{ maxRequestNano: 1e9 }, { queryNano: 1e9 }]) expect((await admin!("PATCH", "/admin/settings", change)).status).toBe(403);
  expect((await admin!("PATCH", "/admin/settings", { fileRetentionMonths: 12 })).status).toBe(200);
  expect((await root!("PATCH", "/admin/settings", { queryNano: 6_000_000 })).status).toBe(200);
});

it("cada persona cambia su contraseña y se cierran sus otras sesiones", async () => {
  const t = await makeTenant(["member"]), email = t.users[0]!.email, next = "otra-clave-larga-456";
  const [here, there] = [await client(app, email), await client(app, email)];
  expect((await here("POST", "/me/password", { current: "no-es-esta", next })).status).toBe(400);
  expect((await here("POST", "/me/password", { current: PASSWORD, next: "corta" })).status).toBe(400);
  expect((await here("POST", "/me/password", { current: PASSWORD, next })).status).toBe(200);
  expect((await here("GET", "/me")).status).toBe(200);
  expect((await there("GET", "/me")).status).toBe(401);
  await expect(client(app, email)).rejects.toThrow("bad_credentials");
  expect((await app.inject({ method: "POST", url: "/api/login", payload: { email, password: next } })).statusCode).toBe(200);
});
