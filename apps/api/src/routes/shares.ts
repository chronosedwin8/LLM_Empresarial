import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { audit, type Db } from "../db.ts";
import { HttpError, notFound } from "../errors.ts";

interface Target { kind: "conversations" | "files"; id: string }
const params = z.object({ id: z.uuid() });

export function shareRoutes(app: FastifyInstance, s: Services) {
  /** Con quién puede compartir: solo sus propios departamentos. */
  app.get("/colleagues", (req) => s.tx(req, async (db) => (await db.query(
    `select d.id, d.name, coalesce((select json_agg(json_build_object('id',u.id,'name',u.name) order by u.name) from department_members x join users u on u.id=x.user_id
         join memberships m on m.user_id=u.id and m.tenant_id=x.tenant_id where x.department_id=d.id and u.id<>$1 and m.disabled_at is null), '[]') as members
     from departments d join department_members me on me.department_id=d.id and me.user_id=$1 order by d.name`, [req.ctx.userId])).rows));

  const own = async (db: Db, t: Target, userId: string) => {
    const sql = t.kind === "files" ? "select 1 from attachments where id=$1 and user_id=$2 and deleted_at is null" : "select 1 from conversations where id=$1 and user_id=$2";
    if (!(await db.query(sql, [t.id, userId])).rowCount) throw notFound();
    return t.kind === "files" ? "file_id" : "conversation_id";
  };
  for (const kind of ["conversations", "files"] as const) {
  app.get(`/${kind}/:id/shares`, (req) => {
    const t = { kind, id: params.parse(req.params).id };
    return s.tx(req, async (db) => {
      const column = await own(db, t, req.ctx.userId);
      const rows = (await db.query(`select department_id, user_id from shares where ${column}=$1`, [t.id])).rows;
      return { departments: rows.filter((r) => !r.user_id).map((r) => r.department_id), users: [...new Set(rows.filter((r) => r.user_id).map((r) => r.user_id))] };
    });
  });
  app.put(`/${kind}/:id/shares`, (req) => {
    const t = { kind, id: params.parse(req.params).id }, list = z.array(z.uuid()).max(200);
    const b = z.object({ departments: list, users: list }).parse(req.body);
    return s.tx(req, async (db) => {
      const column = await own(db, t, req.ctx.userId);
      if (b.departments.some((d) => !req.ctx.departmentIds.includes(d))) throw new HttpError(400, "invalid", "Solo puedes compartir con tus departamentos.");
      const people = (await db.query("select user_id, department_id from department_members where user_id = any($1::uuid[]) and department_id = any($2::uuid[]) and user_id<>$3", [b.users, req.ctx.departmentIds, req.ctx.userId])).rows;
      if (new Set(people.map((p) => p.user_id)).size !== new Set(b.users).size) throw new HttpError(400, "invalid", "Solo puedes compartir con personas de tu departamento.");
      await db.query(`delete from shares where ${column}=$1`, [t.id]);
      for (const x of [...new Set(b.departments)].map((department_id) => ({ department_id, user_id: null })).concat(people))
        await db.query(`insert into shares (tenant_id,${column},department_id,user_id,created_by) values ($1,$2,$3,$4,$5)`, [req.ctx.tenantId, t.id, x.department_id, x.user_id, req.ctx.userId]);
      await audit(db, req.ctx, t.kind === "files" ? "file.share" : "conversation.share", t.id, { departments: b.departments.length, users: b.users.length });
      return { ok: true };
    });
  });
  }
}
