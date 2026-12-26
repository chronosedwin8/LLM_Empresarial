import { afterAll, beforeAll, expect, it } from "vitest";
import { withScope } from "../src/db.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

let app: App;
beforeAll(async () => { app = await makeApp(); });
afterAll(() => app.close());

it("ninguna tabla con tenant_id deja leer, modificar ni insertar en otra organización", async () => {
  const pool = app.services.pool;
  const [a, b] = [await makeTenant(["root", "member"]), await makeTenant()];
  const api = await client(app, a.users[0]!.email);
  const dept = (await api("POST", "/admin/departments", { name: "Finanzas" })).body;
  await api("PATCH", `/admin/users/${a.users[0]!.id}`, { departmentIds: [dept.id] });
  await api("PUT", "/admin/budgets", { scope: "tenant", period: "month", limitNano: 1e12 });
  await api("POST", "/admin/invitations", { email: `${dept.id}@x.local`, role: "member" });
  const file = () => withScope(pool, { tenantId: a.tenantId, userId: a.users[0]!.id }, async (db) => (await db.query(
    "insert into attachments (tenant_id,user_id,name,kind,format,size_bytes,content,tokens) values ($1,$2,'a.txt','text','txt',1,'x',1) returning id", [a.tenantId, a.users[0]!.id])).rows[0].id);
  const conv = (await api("POST", "/conversations")).body;
  const sent = (await api("POST", `/conversations/${conv.id}/messages`, msg("hola", { fileIds: [await file()] }))).body;
  await api("GET", `/messages/${sent.assistantMessageId}/stream`);
  const kept = (await api("POST", "/conversations")).body;
  expect((await api("PUT", `/conversations/${kept.id}/shares`, { departments: [dept.id], users: [] })).status).toBe(200);

  const guide = (await api("POST", "/admin/assistants", { name: "Guía", instructions: "x", departmentIds: [dept.id] })).body.id;
  await withScope(pool, { tenantId: a.tenantId }, (db) => db.query("insert into assistant_files (tenant_id,assistant_id,name,format,size_bytes,content,tokens) values ($1,$2,'a','txt',1,'x',1)", [a.tenantId, guide]));
  await api("POST", "/templates", { title: "Circular", content: "x", published: true });
  const tables: string[] = (await pool.query(
    "select c.table_name from information_schema.columns c join pg_class k on k.relname=c.table_name and k.relkind='r' where column_name='tenant_id' and table_schema='public'")).rows.map((r: { table_name: string }) => r.table_name);
  expect(tables.length).toBeGreaterThanOrEqual(15);
  const own = { tenantId: a.tenantId, userId: a.users[0]!.id };
  const other = { tenantId: b.tenantId, userId: b.users[0]!.id };
  for (const t of tables) {
    const count = (s: object) => withScope(pool, s, async (db) => (await db.query(`select count(*)::int n from ${t} where tenant_id=$1`, [a.tenantId])).rows[0].n);
    expect(await count(own), `${t}: datos propios`).toBeGreaterThan(0);
    expect(await count(other), `${t}: otra organización`).toBe(0);
    expect(await count({}), `${t}: conexión reutilizada sin contexto`).toBe(0);
    if (t !== "audit_logs") {
      const changed = await withScope(pool, other, (db) => db.query(`update ${t} set tenant_id=tenant_id where tenant_id=$1`, [a.tenantId]));
      expect(changed.rowCount, `${t}: update`).toBe(0);
    }
  }
  await expect(withScope(pool, other, (db) => db.query("insert into departments (tenant_id,name) values ($1,'X')", [a.tenantId]))).rejects.toMatchObject({ code: "42501" });
  await expect(withScope(pool, own, (db) => db.query("delete from audit_logs"))).rejects.toMatchObject({ code: "42501" });

  // Un compañero de la misma organización, aun administrador, no abre conversaciones ajenas.
  const mate = await client(app, a.users[1]!.email);
  expect((await mate("GET", `/conversations/${conv.id}`)).status).toBe(404);
  expect((await mate("GET", `/messages/${sent.assistantMessageId}/stream`)).status).toBe(404);
  expect((await mate("GET", "/conversations")).body).toEqual([]);
});

it("el rol de la aplicación no puede eludir RLS", async () => {
  const { rows } = await app.services.pool.query("select rolsuper, rolbypassrls, (select count(*)::int from pg_tables where schemaname='public' and tableowner=current_user) as owned from pg_roles where rolname=current_user");
  expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
});
