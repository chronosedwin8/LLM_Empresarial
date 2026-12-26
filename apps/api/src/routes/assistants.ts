import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx, Services } from "../app.ts";
import type { ContextFile } from "../context.ts";
import { audit, type Db } from "../db.ts";
import { HttpError, notFound } from "../errors.ts";
import { MAX_FILE, prepare } from "../files/files.ts";

const uuid = z.uuid();
const id = z.object({ id: uuid });
const MAX_FILES = 20;
const isAdmin = (ctx: Ctx) => ctx.role === "root" || ctx.role === "admin";
const taken = (message: string) => (e: { code?: string }) => { throw e.code === "23505" ? new HttpError(409, "exists", message) : e.code === "23503" ? new HttpError(400, "invalid", "Modelo o departamento desconocido.") : e; };

/** Asistente activo y permitido para esa persona. */
const usable = (user: string) => `a.active and (not exists (select 1 from assistant_departments x where x.assistant_id=a.id)
  or exists (select 1 from assistant_departments x join department_members d on d.department_id=x.department_id where x.assistant_id=a.id and d.user_id=${user}))`;

/** Precisión o creatividad. Sin valor, el modelo usa el suyo. */
const STYLES = { precise: 0.2, balanced: undefined, creative: 0.8 } as const;
export const temperatureOf = (style?: keyof typeof STYLES) => style && STYLES[style];
export interface Assistant { name: string; style: keyof typeof STYLES; instructions: string; files: ContextFile[] }
/** Vale mientras quien creó la conversación conserve el acceso; quien colabora en ella no lo necesita. */
export async function loadAssistant(db: Db, assistantId: string | null, ownerId: string): Promise<Assistant | undefined> {
  if (!assistantId) return;
  return (await db.query(
    `select a.name, a.style, a.instructions, coalesce((select json_agg(json_build_object('id',f.id,'name',f.name,'kind','text','format',f.format,'content',f.content,'tokens',f.tokens,'size_bytes',f.size_bytes,'deleted',false) order by f.created_at, f.id)
       from assistant_files f where f.assistant_id=a.id), '[]') as files
     from assistants a where a.id=$1 and ${usable("$2")}`, [assistantId, ownerId])).rows[0];
}
export async function checkAssistant(db: Db, assistantId: string, userId: string) {
  if (!(await db.query(`select 1 from assistants a where a.id=$1 and ${usable("$2")}`, [assistantId, userId])).rowCount)
    throw new HttpError(404, "assistant_unavailable", "Ese asistente ya no está disponible.");
}
/** Datos del asistente dentro de la consulta de una conversación `c`. */
export const assistantColumn = `(select json_build_object('id',a.id,'name',a.name,'available',${usable("c.user_id")}) from assistants a where a.id=c.assistant_id) as assistant`;

const templateFields = {
  title: z.string().trim().min(1, "Escribe un título.").max(100), description: z.string().trim().max(200),
  content: z.string().trim().min(1, "Escribe el texto de la plantilla.").max(20_000),
  published: z.boolean(), departmentId: uuid.nullable(),
};
export function assistantRoutes(app: FastifyInstance, s: Services) {
  app.get("/assistants", (req) => s.tx(req, async (db) =>
    (await db.query(`select a.id, a.name, a.area, a.icon, a.outputs, a.description, a.model_id from assistants a where ${usable("$1")} order by a.area = '' desc, a.name`, [req.ctx.userId])).rows));

  // Las publicadas las administra quien administra la organización; las personales, su dueño.
  app.get("/templates", (req) => s.tx(req, async (db) =>
    (await db.query(
      `select t.id, t.title, t.description, t.content, t.published, t.department_id, d.name as department, case when t.published then $2 else true end as editable
       from templates t left join departments d on d.id=t.department_id
       where not t.published or $2 or t.department_id is null or t.department_id = any($1::uuid[]) order by t.published desc, lower(t.title)`, [req.ctx.departmentIds, isAdmin(req.ctx)])).rows));
  const canPublish = (ctx: Ctx, on?: boolean) => { if (on && !isAdmin(ctx)) throw new HttpError(403, "forbidden", "Solo un administrador puede publicar plantillas."); };
  app.post("/templates", (req) => {
    const b = z.object({ ...templateFields, description: templateFields.description.default(""), published: templateFields.published.default(false), departmentId: templateFields.departmentId.default(null) }).parse(req.body);
    canPublish(req.ctx, b.published);
    return s.tx(req, async (db) => {
      if ((await db.query("select count(*)::int n from templates where user_id=$1 and not published", [req.ctx.userId])).rows[0].n >= 200) throw new HttpError(400, "too_many", "Llegaste al máximo de 200 plantillas propias.");
      const row = (await db.query("insert into templates (tenant_id,user_id,title,description,content,published,department_id) values ($1,$2,$3,$4,$5,$6,$7) returning id",
        [req.ctx.tenantId, req.ctx.userId, b.title, b.description, b.content, b.published, b.published ? b.departmentId : null])).rows[0];
      if (b.published) await audit(db, req.ctx, "template.publish", row.id, { title: b.title });
      return row;
    }).catch(taken(""));
  });
  async function own(db: Db, ctx: Ctx, templateId: string) {
    const t = (await db.query("select title, published, user_id from templates where id=$1", [templateId])).rows[0];
    if (!t || (t.published && !isAdmin(ctx))) throw notFound();
    return t;
  }
  app.patch("/templates/:id", (req) => {
    const p = id.parse(req.params), b = z.object(templateFields).partial().parse(req.body);
    canPublish(req.ctx, b.published);
    return s.tx(req, async (db) => {
      const t = await own(db, req.ctx, p.id);
      if (b.published === false && t.published && t.user_id !== req.ctx.userId) throw new HttpError(403, "forbidden", "Solo quien la creó puede volverla personal. Puedes eliminarla.");
      const published = b.published ?? t.published;
      await db.query(
        `update templates set title=coalesce($2,title), description=coalesce($3,description), content=coalesce($4,content), published=$5,
           department_id=case when not $5 then null when $6 then $7::uuid else department_id end where id=$1`,
        [p.id, b.title ?? null, b.description ?? null, b.content ?? null, published, b.departmentId !== undefined, b.departmentId ?? null]);
      if (published || t.published) await audit(db, req.ctx, published ? "template.publish" : "template.delete", p.id, { title: b.title ?? t.title });
      return { ok: true };
    }).catch(taken(""));
  });
  app.delete("/templates/:id", async (req, reply) => {
    const p = id.parse(req.params);
    await s.tx(req, async (db) => {
      const t = await own(db, req.ctx, p.id);
      await db.query("delete from templates where id=$1", [p.id]);
      if (t.published) await audit(db, req.ctx, "template.delete", p.id, { title: t.title });
    });
    return reply.code(204).send();
  });
}

const fields = {
  area: z.string().trim().max(40), icon: z.string().regex(/^[a-z]{1,20}$/), style: z.enum(["precise", "balanced", "creative"]), outputs: z.array(z.string().trim().min(1).max(80)).max(8, "Hasta 8 entregables."),
  name: z.string().trim().min(1, "Escribe un nombre.").max(80), description: z.string().trim().max(200),
  instructions: z.string().trim().min(1, "Escribe las instrucciones.").max(12_000),
  modelId: z.string().max(100).nullable(), active: z.boolean(), departmentIds: z.array(uuid).max(50),
};
export function assistantAdminRoutes(app: FastifyInstance, s: Services) {
  app.get("/assistants", (req) => s.tx(req, async (db) =>
    (await db.query(
      `select a.id, a.name, a.area, a.icon, a.style, a.outputs, a.description, a.instructions, a.model_id, a.active, array(select department_id from assistant_departments d where d.assistant_id=a.id) as department_ids,
         coalesce((select json_agg(json_build_object('id',f.id,'name',f.name,'size_bytes',f.size_bytes) order by f.created_at, f.id) from assistant_files f where f.assistant_id=a.id), '[]') as files
       from assistants a order by a.name`)).rows));
  async function setDepartments(db: Db, tenantId: string, assistantId: string, ids: string[]) {
    await db.query("delete from assistant_departments where assistant_id=$1", [assistantId]);
    await db.query("insert into assistant_departments (tenant_id,assistant_id,department_id) select $1, $2, unnest($3::uuid[])", [tenantId, assistantId, [...new Set(ids)]]);
  }
  const exists = taken("Ya existe un asistente con ese nombre.");
  app.post("/assistants", (req) => {
    const b = z.object({ ...fields, description: fields.description.default(""), modelId: fields.modelId.default(null), area: fields.area.default(""), icon: fields.icon.default("chat"), style: fields.style.default("balanced"), outputs: fields.outputs.default([]), active: fields.active.default(true), departmentIds: fields.departmentIds.default([]) }).parse(req.body);
    return s.tx(req, async (db) => {
      const row = (await db.query("insert into assistants (tenant_id,name,description,instructions,model_id,active,area,icon,style,outputs) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",
        [req.ctx.tenantId, b.name, b.description, b.instructions, b.modelId, b.active, b.area, b.icon, b.style, b.outputs])).rows[0];
      await setDepartments(db, req.ctx.tenantId, row.id, b.departmentIds);
      await audit(db, req.ctx, "assistant.create", row.id, { name: b.name });
      return row;
    }).catch(exists);
  });
  app.patch("/assistants/:id", (req) => {
    const p = id.parse(req.params), b = z.object(fields).partial().parse(req.body);
    return s.tx(req, async (db) => {
      const row = (await db.query(
        `update assistants set name=coalesce($2,name), description=coalesce($3,description), instructions=coalesce($4,instructions), active=coalesce($5,active),
           model_id=case when $6 then $7 else model_id end, area=coalesce($8,area), icon=coalesce($9,icon), style=coalesce($10,style), outputs=coalesce($11,outputs) where id=$1 returning name`,
        [p.id, b.name ?? null, b.description ?? null, b.instructions ?? null, b.active ?? null, b.modelId !== undefined, b.modelId ?? null, b.area ?? null, b.icon ?? null, b.style ?? null, b.outputs ?? null])).rows[0];
      if (!row) throw notFound();
      if (b.departmentIds) await setDepartments(db, req.ctx.tenantId, p.id, b.departmentIds);
      await audit(db, req.ctx, "assistant.update", p.id, { name: row.name });
      return { ok: true };
    }).catch(exists);
  });
  app.delete("/assistants/:id", async (req, reply) => {
    const p = id.parse(req.params);
    await s.tx(req, async (db) => {
      const row = (await db.query("delete from assistants where id=$1 returning name", [p.id])).rows[0];
      if (!row) throw notFound();
      await audit(db, req.ctx, "assistant.delete", p.id, { name: row.name });
    });
    return reply.code(204).send();
  });
  app.post("/assistants/:id/files", { bodyLimit: MAX_FILE }, async (req) => {
    const p = id.parse(req.params), { name } = z.object({ name: z.string().min(1).max(500) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "invalid", "Falta el archivo.");
    const bytes = req.body, f = await prepare(name, bytes);
    if (f.kind !== "text") throw new HttpError(400, "unsupported_file", "Un asistente solo consulta documentos con texto. Las imágenes y los PDF escaneados no se pueden usar.");
    return s.tx(req, async (db) => {
      // El bloqueo evita que dos subidas simultáneas superen el máximo.
      const a = (await db.query("select name from assistants where id=$1 for update", [p.id])).rows[0];
      if (!a) throw notFound();
      if ((await db.query("select count(*)::int n from assistant_files where assistant_id=$1", [p.id])).rows[0].n >= MAX_FILES) throw new HttpError(400, "too_many", `Un asistente admite hasta ${MAX_FILES} documentos.`);
      const row = (await db.query("insert into assistant_files (tenant_id,assistant_id,name,format,size_bytes,content,tokens) values ($1,$2,$3,$4,$5,$6,$7) returning id, name, size_bytes",
        [req.ctx.tenantId, p.id, f.name, f.format, bytes.length, (f.content ?? "").replaceAll("\u0000", ""), f.tokens])).rows[0];
      await audit(db, req.ctx, "assistant.update", p.id, { name: a.name, added: f.name });
      return row;
    });
  });
  app.delete("/assistants/:id/files/:file", async (req, reply) => {
    const p = z.object({ id: uuid, file: uuid }).parse(req.params);
    await s.tx(req, async (db) => {
      const row = (await db.query("delete from assistant_files where id=$1 and assistant_id=$2 returning name", [p.file, p.id])).rows[0];
      if (!row) throw notFound();
      await audit(db, req.ctx, "assistant.update", p.id, { removed: row.name });
    });
    return reply.code(204).send();
  });
}
