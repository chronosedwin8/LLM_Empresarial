import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Services } from "../app.ts";
import { hashToken, newToken } from "../auth.ts";
import { lockTenant, reserve, settle } from "../budget.ts";
import { audit, type Db } from "../db.ts";
import { HttpError, notFound } from "../errors.ts";
import { costNano, estimateTokens, reasoningFor, type Usage } from "../gateway/types.ts";
import { describe, privacySchema, Vault, type Counts } from "../privacy.ts";
import { explain } from "../runs.ts";
import { IMAGE_OUTPUT, levelOf, modelWithPrices } from "./chat.ts";

const uuid = z.uuid();
/** Root no se asigna desde la aplicación: solo con `pnpm root:set`. */
const role = z.enum(["admin", "manager", "member"]);
const rootOnly = (req: FastifyRequest, message: string) => { if (req.ctx.role !== "root") throw new HttpError(403, "root_only", message); };
/** Nadie más cambia la cuenta de Root ni sus límites. */
async function protectRoot(db: Db, req: FastifyRequest, userId: string | null | undefined) {
  if (req.ctx.role !== "root" && (await db.query("select 1 from memberships where tenant_id=$1 and user_id=$2 and role='root'", [req.ctx.tenantId, userId])).rowCount)
    throw new HttpError(403, "root_only", "Solo Root puede cambiar su propia cuenta.");
}
const conflict = (message: string) => (e: { code?: string }) => { throw e.code === "23505" ? new HttpError(409, "exists", message) : e; };

const limitFields = {
  /** null = sin lista propia / sin límite */
  allowedModels: z.array(z.string().max(100)).max(100).nullable().optional(),
  monthLimitNano: z.number().int().nonnegative().max(1e15).nullable().optional(),
};
async function checkModels(db: Db, ids: string[] | null) {
  const unique = ids && [...new Set(ids)];
  if (unique && (await db.query("select 1 from models where id = any($1)", [unique])).rowCount !== unique.length) throw new HttpError(400, "invalid", "Modelo desconocido.");
  return unique;
}
async function setMonthLimit(db: Db, tenantId: string, scope: "user" | "department", id: string, limit: number | null) {
  if (limit === null) await db.query("delete from budgets where scope=$1 and scope_id=$2 and period='month'", [scope, id]);
  else await db.query(`insert into budgets (tenant_id,scope,scope_id,period,limit_nano) values ($1,$2,$3,'month',$4)
    on conflict (tenant_id,scope,scope_id,period) do update set limit_nano=excluded.limit_nano`, [tenantId, scope, id, limit]);
}
const monthColumns = (scope: "user" | "department", id: string, simulated: string) => `
  (select limit_nano from budgets b where b.scope='${scope}' and b.scope_id=${id} and b.period='month') as month_limit_nano,
  coalesce((select sum(case l.status when 'reserved' then l.reserved_nano else l.cost_nano end) from usage_ledger l join tenants t on t.id=l.tenant_id
    where l.${scope}_id=${id} and l.simulated=${simulated} and l.status <> 'released' and l.created_at >= date_trunc('month', now(), t.timezone)),0)::bigint as month_spent_nano`;

export function adminRoutes(app: FastifyInstance, s: Services) {
  // Usuarios
  app.get("/users", (req) => s.tx(req, async (db) => ({
    users: (await db.query(
      `select u.id, u.name, u.email, m.role, m.disabled_at, m.allowed_models, m.web_allowed,
         ${monthColumns("user", "u.id", "$2")},
         array(select department_id from department_members d where d.user_id=u.id order by d.created_at) as department_ids
       from memberships m join users u on u.id=m.user_id where m.tenant_id=$1 order by u.name`, [req.ctx.tenantId, s.simulated])).rows,
    invitations: (await db.query("select id, email, role, expires_at from invitations where accepted_at is null and expires_at > now() order by created_at desc")).rows,
  })));
  app.patch("/users/:id", (req) => {
    const p = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ role: role.optional(), disabled: z.boolean().optional(), departmentIds: z.array(uuid).max(50).optional(), /** Permiso para consultar internet. */ webAllowed: z.boolean().optional(), ...limitFields }).parse(req.body);
    if (p.id === req.ctx.userId && (b.role || b.disabled !== undefined)) throw new HttpError(400, "self", "No puedes cambiar tu propio rol ni desactivarte.");
    return s.tx(req, async (db) => {
      const { tenantId } = req.ctx;
      await protectRoot(db, req, p.id);
      const done = await db.query(
        `update memberships set role=coalesce($3,role), disabled_at=case when $4::boolean is null then disabled_at when $4 then now() end
         where tenant_id=$1 and user_id=$2`, [tenantId, p.id, b.role ?? null, b.disabled ?? null]);
      if (!done.rowCount) throw notFound();
      if (b.webAllowed !== undefined) await db.query("update memberships set web_allowed=$3 where tenant_id=$1 and user_id=$2", [tenantId, p.id, b.webAllowed]);
      if (b.allowedModels !== undefined)
        await db.query("update memberships set allowed_models=$3 where tenant_id=$1 and user_id=$2", [tenantId, p.id, await checkModels(db, b.allowedModels)]);
      if (b.monthLimitNano !== undefined) await setMonthLimit(db, tenantId, "user", p.id, b.monthLimitNano);
      if (b.disabled) await db.query("delete from sessions where tenant_id=$1 and user_id=$2", [tenantId, p.id]);
      if (b.departmentIds) {
        await db.query("delete from department_members where user_id=$1 and not department_id = any($2::uuid[])", [p.id, b.departmentIds]);
        for (const d of b.departmentIds)
          await db.query("insert into department_members (tenant_id,department_id,user_id) values ($1,$2,$3) on conflict do nothing", [tenantId, d, p.id]);
      }
      await audit(db, req.ctx, "user.update", p.id, b);
      return { ok: true };
    });
  });
  app.post("/invitations", (req) => {
    const b = z.object({ email: z.string().trim().toLowerCase().pipe(z.email("Correo no válido.")), role, departmentId: uuid.nullish() }).parse(req.body);
    const token = newToken();
    return s.tx(req, async (db) => {
      if ((await db.query("select 1 from memberships m join users u on u.id=m.user_id where m.tenant_id=$1 and u.email=$2", [req.ctx.tenantId, b.email])).rowCount)
        throw new HttpError(409, "exists", "Ese usuario ya pertenece a la organización.");
      await db.query("delete from invitations where email=$1 and accepted_at is null", [b.email]);
      const row = (await db.query(
        "insert into invitations (tenant_id,email,role,department_id,token_hash,expires_at) values ($1,$2,$3,$4,$5, now() + interval '7 days') returning id",
        [req.ctx.tenantId, b.email, b.role, b.departmentId ?? null, hashToken(token)])).rows[0];
      await audit(db, req.ctx, "invitation.create", row.id, { email: b.email, role: b.role });
      return { id: row.id, url: `${s.config.APP_ORIGIN}/invitacion/${token}` };
    });
  });
  app.delete("/invitations/:id", async (req, reply) => {
    const p = z.object({ id: uuid }).parse(req.params);
    await s.tx(req, async (db) => {
      if (!(await db.query("delete from invitations where id=$1 and accepted_at is null", [p.id])).rowCount) throw notFound();
      await audit(db, req.ctx, "invitation.revoke", p.id);
    });
    return reply.code(204).send();
  });

  // Departamentos
  app.get("/departments", (req) => s.tx(req, async (db) =>
    (await db.query(`select d.id, d.name, d.allowed_models, (select count(*)::int from department_members m where m.department_id=d.id) as members,
       ${monthColumns("department", "d.id", "$1")} from departments d order by name`, [s.simulated])).rows));
  const deptName = z.object({ name: z.string().trim().min(1, "Escribe un nombre.").max(80) });
  app.post("/departments", (req) => {
    const b = deptName.parse(req.body);
    return s.tx(req, async (db) => {
      const row = (await db.query("insert into departments (tenant_id,name) values ($1,$2) returning id, name", [req.ctx.tenantId, b.name])).rows[0];
      await audit(db, req.ctx, "department.create", row.id, b);
      return row;
    }).catch(conflict("Ya existe un departamento con ese nombre."));
  });
  app.patch("/departments/:id", (req) => {
    const p = z.object({ id: uuid }).parse(req.params);
    const b = deptName.partial().extend(limitFields).parse(req.body);
    return s.tx(req, async (db) => {
      if (!(await db.query("update departments set name=coalesce($2,name) where id=$1", [p.id, b.name ?? null])).rowCount) throw notFound();
      if (b.allowedModels !== undefined) await db.query("update departments set allowed_models=$2 where id=$1", [p.id, await checkModels(db, b.allowedModels)]);
      if (b.monthLimitNano !== undefined) await setMonthLimit(db, req.ctx.tenantId, "department", p.id, b.monthLimitNano);
      await audit(db, req.ctx, "department.update", p.id, b);
      return { ok: true };
    }).catch(conflict("Ya existe un departamento con ese nombre."));
  });
  app.delete("/departments/:id", async (req, reply) => {
    const p = z.object({ id: uuid }).parse(req.params);
    await s.tx(req, async (db) => {
      await db.query("delete from budgets where scope='department' and scope_id=$1", [p.id]);
      if (!(await db.query("delete from departments where id=$1", [p.id])).rowCount) throw notFound();
      await audit(db, req.ctx, "department.delete", p.id);
    });
    return reply.code(204).send();
  });

  // Modelos
  /** Llamada mínima al proveedor. Lo que publica AWS sobre disponibilidad no basta: solo invocar lo confirma. Se registra como consumo. */
  async function testModel(req: FastifyRequest, id: string): Promise<string | null> {
    const { tenantId, userId, departmentIds } = req.ctx;
    const { ledgerId, model, prices, maxOutputTokens } = await s.tx(req, async (db) => {
      const { model, prices } = await modelWithPrices(db, id);
      if (!model) throw notFound();
      if (!prices.length) throw new HttpError(400, "no_price", "No se puede habilitar un modelo sin precio verificado.");
      const maxOutputTokens = model.capabilities.image_output ? IMAGE_OUTPUT : 64;
      await lockTenant(db, tenantId);
      const amountNano = costNano(prices, { inputTokens: 100, outputTokens: maxOutputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 });
      const ledgerId = await reserve(db, { tenantId, userId, departmentId: departmentIds[0] ?? null, conversationId: randomUUID(), messageId: randomUUID(), idempotencyKey: randomUUID(), modelId: id, prices, simulated: s.simulated, amountNano });
      return { ledgerId, model, prices, maxOutputTokens };
    });
    const messages = [{ role: "user" as const, content: model.capabilities.image_output ? "Un círculo azul sobre fondo blanco." : "Di hola." }];
    const started = Date.now();
    let usage: Usage | undefined, text = "", error: string | null = null;
    try {
      for await (const ev of s.adapterFor(model.adapter).stream({ providerModelId: model.provider_model_id, system: "Responde en español.", messages, maxOutputTokens, reasoning: reasoningFor(model.capabilities), signal: AbortSignal.timeout(model.capabilities.image_output ? 90_000 : 30_000) })) {
        if (ev.type === "usage") usage = ev.usage;
        if (ev.type === "delta") text += ev.text;
      }
    } catch (err) {
      error = (err as Error).name === "TimeoutError" ? "El modelo no respondió a tiempo." : explain(err as Error);
      req.log.warn({ model: id, errName: (err as Error).name, errMessage: (err as Error).message }, "modelo no disponible");
    }
    const free = !usage && !text;
    const used = usage ?? { inputTokens: free ? 0 : 20, outputTokens: estimateTokens(text), cacheReadTokens: 0, cacheWriteTokens: 0 };
    await s.tx(req, async (db) => {
      await settle(db, ledgerId, { status: free ? "released" : "settled", usage: used, costNano: free ? 0 : costNano(prices, used), estimated: !usage && !free, durationMs: Date.now() - started });
      await db.query(`insert into tenant_models (tenant_id,model_id,tested_at,test_error) values ($1,$2,now(),$3)
        on conflict (tenant_id,model_id) do update set tested_at=now(), test_error=excluded.test_error`, [tenantId, id, error]);
      await audit(db, req.ctx, "model.test", id, { ok: !error });
    });
    return error;
  }
  app.post("/models/:id/test", async (req) => {
    const error = await testModel(req, z.object({ id: z.string().max(100) }).parse(req.params).id);
    return { ok: !error, error };
  });
  app.get("/models", (req) => s.tx(req, async (db) =>
    (await db.query(
      `select m.id, m.provider, m.provider_model_id, m.display_name, m.description, m.lifecycle, m.notes, m.context_window,
         coalesce(tm.enabled,false) as enabled, coalesce(tm.is_default,false) as is_default, tm.tested_at, tm.test_error, m.capabilities,
         (select json_agg(p order by p.min_input_tokens) from (select min_input_tokens, input_nano, output_nano, source from model_prices x
            where x.model_id=m.id and x.effective_from=(select max(effective_from) from model_prices y where y.model_id=m.id and y.effective_from<=now())) p) as prices
       from models m left join tenant_models tm on tm.model_id=m.id order by enabled desc, m.display_name`)).rows.map((m) => ({ ...m, cost_level: levelOf(m.capabilities, m.prices?.[0]?.output_nano) }))));
  app.patch("/models/:id", async (req) => {
    const p = z.object({ id: z.string().max(100) }).parse(req.params);
    const b = z.object({ enabled: z.boolean().optional(), isDefault: z.literal(true).optional() }).parse(req.body);
    if (!s.simulated && (b.enabled || b.isDefault)) {
      const known = await s.tx(req, async (db) => (await db.query("select tested_at, test_error from tenant_models where model_id=$1", [p.id])).rows[0]);
      if (!known?.tested_at || known.test_error) {
        const error = await testModel(req, p.id);
        if (error) throw new HttpError(400, "model_unreachable", error);
      }
    }
    return s.tx(req, async (db) => {
      const { model, prices } = await modelWithPrices(db, p.id);
      if (!model) throw notFound();
      if (b.isDefault && model.capabilities.image_output) throw new HttpError(400, "invalid", "El modelo predeterminado debe poder conversar.");
      const enable = b.enabled ?? (b.isDefault || model.enabled);
      if (enable && !prices.length) throw new HttpError(400, "no_price", "No se puede habilitar un modelo sin precio verificado.");
      if (enable && model.lifecycle === "retired") throw new HttpError(400, "retired", "El modelo fue retirado.");
      if (!enable && (await db.query("select 1 from tenant_models where model_id=$1 and is_default", [p.id])).rowCount)
        throw new HttpError(400, "is_default", "Elige otro modelo predeterminado antes de deshabilitar este.");
      if (b.isDefault) await db.query("update tenant_models set is_default=false where is_default");
      await db.query(
        `insert into tenant_models (tenant_id,model_id,enabled,is_default) values ($1,$2,$3,$4)
         on conflict (tenant_id,model_id) do update set enabled=excluded.enabled, is_default=tenant_models.is_default or excluded.is_default`,
        [req.ctx.tenantId, p.id, enable, b.isDefault ?? false]);
      await audit(db, req.ctx, "model.update", p.id, b);
      return { ok: true };
    });
  });

  // Presupuestos
  app.get("/settings", (req) => s.tx(req, async (db) => (await db.query("select max_request_nano, query_nano, file_retention_months, web_allowed from tenants where id=$1", [req.ctx.tenantId])).rows[0]));
  const nano = z.number().int().max(1e15);
  app.patch("/settings", (req) => {
    const b = z.object({ maxRequestNano: nano.positive().optional(), queryNano: nano.positive().optional(), /** null = no eliminar */ fileRetentionMonths: z.number().int().min(1).max(120).nullable().optional(), /** Internet para toda la organización. */ webAllowed: z.boolean().optional() }).parse(req.body);
    if (b.maxRequestNano !== undefined || b.queryNano !== undefined) rootOnly(req, "Solo Root puede cambiar el máximo por mensaje y el valor de la consulta.");
    return s.tx(req, async (db) => {
      await db.query("update tenants set max_request_nano=coalesce($2,max_request_nano), query_nano=coalesce($3,query_nano) where id=$1", [req.ctx.tenantId, b.maxRequestNano ?? null, b.queryNano ?? null]);
      if (b.fileRetentionMonths !== undefined) await db.query("update tenants set file_retention_months=$2 where id=$1", [req.ctx.tenantId, b.fileRetentionMonths]);
      if (b.webAllowed !== undefined) await db.query("update tenants set web_allowed=$2 where id=$1", [req.ctx.tenantId, b.webAllowed]);
      await audit(db, req.ctx, "settings.update", undefined, b);
      return { ok: true };
    });
  });
  app.get("/privacy", (req) => s.tx(req, async (db) => (await db.query("select privacy from tenants where id=$1", [req.ctx.tenantId])).rows[0].privacy));
  app.put("/privacy", (req) => {
    const b = privacySchema.parse(req.body);
    b.terms = [...new Set(b.terms)];
    return s.tx(req, async (db) => {
      await db.query("update tenants set privacy=$2 where id=$1", [req.ctx.tenantId, b]);
      await audit(db, req.ctx, "privacy.update", undefined, { mode: b.mode, off: b.off, terms: b.terms.length });
      return b;
    });
  });
  /** Muestra cómo quedaría un texto con esos ajustes. No guarda ni envía nada. */
  app.post("/privacy/test", async (req) => {
    const b = z.object({ text: z.string().max(20_000), privacy: privacySchema }).parse(req.body), counts: Counts = {};
    return { text: new Vault({ ...b.privacy, mode: "hide" }, "prueba", s.brand.institution).mask(b.text, counts), found: describe(counts) };
  });
  app.get("/storage", (req) => s.tx(req, async (db) => ({
    s3: !!s.config.S3_BUCKET, retention_months: (await db.query("select file_retention_months m from tenants where id=$1", [req.ctx.tenantId])).rows[0].m,
    /** Archivos por meses cumplidos de antigüedad, para saber a cuántos afecta un cambio. */
    ages: (await db.query("select * from storage_summary() order by months")).rows,
  })));
  app.put("/budgets", (req) => {
    const b = z.object({ scope: z.enum(["tenant", "department", "user"]), scopeId: uuid.nullish(), period: z.enum(["day", "month"]), limitNano: nano.nonnegative() }).parse(req.body);
    if (b.scope === "tenant") rootOnly(req, "Solo Root puede cambiar el tope de la organización.");
    return s.tx(req, async (db) => {
      const { tenantId } = req.ctx;
      const scopeId = b.scope === "tenant" ? tenantId : b.scopeId;
      const known = b.scope === "tenant" || (await db.query(
        b.scope === "user" ? "select 1 from memberships where tenant_id=$1 and user_id=$2" : "select 1 from departments where tenant_id=$1 and id=$2", [tenantId, scopeId])).rowCount;
      if (!known) throw notFound();
      if (b.scope === "user") await protectRoot(db, req, scopeId);
      await db.query(
        `insert into budgets (tenant_id,scope,scope_id,period,limit_nano) values ($1,$2,$3,$4,$5)
         on conflict (tenant_id,scope,scope_id,period) do update set limit_nano=excluded.limit_nano`, [tenantId, b.scope, scopeId, b.period, b.limitNano]);
      await audit(db, req.ctx, "budget.set", scopeId!, b);
      return { ok: true };
    });
  });
  app.delete("/budgets/:id", async (req, reply) => {
    const p = z.object({ id: uuid }).parse(req.params);
    await s.tx(req, async (db) => {
      const old = (await db.query("select scope, scope_id from budgets where id=$1", [p.id])).rows[0];
      if (!old) throw notFound();
      if (old.scope === "tenant") rootOnly(req, "Solo Root puede quitar el tope de la organización.");
      if (old.scope === "user") await protectRoot(db, req, old.scope_id);
      await db.query("delete from budgets where id=$1", [p.id]);
      await audit(db, req.ctx, "budget.delete", p.id);
    });
    return reply.code(204).send();
  });

  app.get("/audit", (req) => s.tx(req, async (db) =>
    (await db.query(
      `select a.id, a.action, a.target, a.detail, a.created_at, u.name as user_name from audit_logs a
       left join users u on u.id=a.user_id order by a.created_at desc limit 200`)).rows));
}
