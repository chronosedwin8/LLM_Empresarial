import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

let app: App;
beforeAll(async () => { app = await makeApp(); });
afterAll(() => app.close());

it("suma por departamento, persona, modelo, día y hora, en la zona horaria de la organización", async () => {
  const t = await makeTenant(["admin", "member", "member"]);
  const other = await makeTenant();
  const api = await client(app, t.users[0]!.email);
  const dept = (await api("POST", "/admin/departments", { name: "Compras" })).body.id;
  await api("PATCH", `/admin/users/${t.users[1]!.id}`, { departmentIds: [dept] });
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  await db.connect();
  const add = async (tenant: string, user: string, department: string | null, model: string, at: string, cost: number, status = "settled") => {
    await db.query("select set_config('app.tenant_id',$1,false)", [tenant]);
    await db.query(`insert into usage_ledger (tenant_id,user_id,department_id,conversation_id,message_id,idempotency_key,model_id,price_effective_from,simulated,status,reserved_nano,cost_nano,input_tokens,output_tokens,duration_ms,created_at)
      values ($1,$2,$3,$4::uuid,$4::uuid,$4::uuid::text,$5,now(),true,$6,0,$7,100,10,2000,$8)`, [tenant, user, department, randomUUID(), model, status, cost, at]);
  };
  const [admin, ana] = [t.users[0]!.id, t.users[1]!.id];
  // 03:00 UTC del día 11 son las 22:00 del día 10 en Bogotá.
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-11T03:00:00Z", 6_000_000);
  await add(t.tenantId, ana, dept, "nova-2-lite", "2026-11-12T15:00:00Z", 3_000_000);
  await add(t.tenantId, admin, null, "nova-2-lite", "2026-11-12T15:30:00Z", 1_000_000);
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-12T16:00:00Z", 0, "released");
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-08T16:00:00Z", 5_000_000);
  await add(other.tenantId, other.users[0]!.id, null, "nova-pro", "2026-11-12T15:00:00Z", 99_000_000);
  await db.end();

  const get = async (extra = "") => (await api("GET", `/admin/stats?from=2026-11-10&to=2026-11-12${extra}`)).body;
  const s = await get();
  expect(s.total).toMatchObject({ requests: 3, cost_nano: 10_000_000, people: 2, failed: 1, input_tokens: 400 });
  expect(s.previous).toMatchObject({ requests: 1, cost_nano: 5_000_000 });
  expect(s.byDay).toEqual([{ day: "2026-11-10", requests: 1, cost_nano: 6_000_000, people: 1 }, { day: "2026-11-11", requests: 0, cost_nano: 0, people: 0 }, { day: "2026-11-12", requests: 2, cost_nano: 4_000_000, people: 2 }]);
  expect(s.byHour.filter((h: any) => h.requests).map((h: any) => [h.hour, h.requests])).toEqual([[10, 2], [22, 1]]);
  expect(s.byDepartment.map((d: any) => [d.label, d.cost_nano, d.members])).toEqual([["Compras", 9_000_000, 1], ["Sin departamento", 1_000_000, 0]]);
  expect(s.byUser[0]).toMatchObject({ id: ana, departments: "Compras", active_days: 2, requests: 2 });
  expect(s.byModel.map((m: any) => [m.id, m.cost_nano, m.failed, m.duration_ms])).toEqual([["nova-pro", 6_000_000, 1, 2000], ["nova-2-lite", 4_000_000, 0, 2000]]);
  expect(s.idle.map((u: any) => u.id)).toEqual([t.users[2]!.id]);
  for (const list of [s.byDepartment, s.byUser, s.byModel, s.byDay, s.byHour]) expect(list.reduce((n: number, r: any) => n + r.cost_nano, 0)).toBe(s.total.cost_nano);

  expect((await get(`&department=${dept}&model=nova-pro`)).total).toMatchObject({ requests: 1, cost_nano: 6_000_000 });
  expect((await get(`&user=${admin}`)).total.cost_nano).toBe(1_000_000);
  expect((await api("GET", "/admin/stats?from=2026-11-12&to=2026-11-10")).status).toBe(400);
  expect((await api("GET", "/admin/stats?from=2024-01-01&to=2026-11-10")).status).toBe(400);
});

it("cada persona ve solo sus creaciones", async () => {
  const t = await makeTenant(["admin", "member"]);
  const [admin, user] = await Promise.all(t.users.map((u) => client(app, u.email)));
  const c = (await user!("POST", "/conversations")).body.id;
  const r = await user!("POST", `/conversations/${c}/messages`, msg("[[web]]"));
  await user!("GET", `/messages/${r.body.assistantMessageId}/stream`);
  expect((await user!("GET", "/creations")).body).toEqual([expect.objectContaining({ conversation_id: c, title: "[[web]]", content: expect.stringContaining("saludo.html") })]);
  expect((await admin!("GET", "/creations")).body).toEqual([]);
  await user!("DELETE", `/conversations/${c}`);
  expect((await user!("GET", "/creations")).body).toEqual([]);
});
