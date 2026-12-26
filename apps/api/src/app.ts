import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { ZodError } from "zod";
import type { Config } from "./config.ts";
import { Brand, brandRoutes } from "./brand.ts";
import { createPool, withScope, type Db } from "./db.ts";
import { hashToken } from "./auth.ts";
import { moneyIn, moneyOut } from "./money.ts";
import { HttpError } from "./errors.ts";
import { createAdapters } from "./gateway/adapters.ts";
import type { ProviderAdapter } from "./gateway/types.ts";
import { RunManager } from "./runs.ts";
import { assistantAdminRoutes, assistantRoutes } from "./routes/assistants.ts";
import { accountRoutes, authRoutes } from "./routes/auth.ts";
import { chatRoutes } from "./routes/chat.ts";
import { adminRoutes } from "./routes/admin.ts";
import { exportRoutes } from "./routes/exports.ts";
import { fileRoutes } from "./routes/files.ts";
import { maintain } from "./files/library.ts";
import { createStore, type FileStore } from "./files/store.ts";
import { shareRoutes } from "./routes/shares.ts";
import { reportRoutes } from "./routes/reports.ts";
import { statsRoutes } from "./routes/stats.ts";
import { createWeb, type Web } from "./tools/web.ts";
import { usageRoutes } from "./routes/usage.ts";

export interface Ctx {
  tenantId: string; userId: string; tokenHash: string; role: "root" | "admin" | "manager" | "member";
  name: string; email: string; org: string; departmentIds: string[]; /** Efectivos: lista propia o, si no hay, la de sus departamentos. null = todos. */
  allowedModels: string[] | null;
  /** Valor de una consulta de referencia. Solo Root puede conocerlo. */
  queryNano: number;
  privacyMode: string;
  /** Internet: lo permite la organización (y el administrador a esta persona), y si la persona lo tiene activado. */
  webAllowed: boolean; webAccess: boolean;
}
declare module "fastify" { interface FastifyRequest { ctx: Ctx }
  interface FastifyInstance { services: Services }
}
export const SESSION_COOKIE = "aiw_session";

export interface Services {
  config: Config; pool: pg.Pool; runs: RunManager; files: FileStore; brand: Brand; simulated: boolean;
  adapterFor: (name: string) => ProviderAdapter;
  web: Web;
  /** Transacción con el contexto del usuario autenticado. */
  tx: <T>(req: FastifyRequest, fn: (db: Db) => Promise<T>) => Promise<T>;
}

export async function buildApp(config: Config, opts: { adapterFor?: Services["adapterFor"]; web?: Web; logger?: boolean } = {}) {
  // Los logs registran ruta, estado e identificador; nunca cuerpos ni contenido.
  const app = Fastify({ logger: opts.logger ?? true, genReqId: () => randomUUID(), bodyLimit: 2 * 1024 * 1024 });
  const pool = createPool(config.DATABASE_URL);
  pool.on("error", (err) => app.log.error({ err }, "conexión inactiva perdida"));
  const files = createStore(config), brand = new Brand(config.BRAND_DIR);
  const simulated = config.INFERENCE_MODE !== "live", adapterFor = opts.adapterFor ?? createAdapters(config);
  const runs = new RunManager(pool, app.log, files, brand, { simulated, adapterFor });
  const s: Services = {
    config, pool, runs, files, brand, simulated, adapterFor, web: opts.web ?? createWeb(config),
    tx: (req, fn) => withScope(pool, req.ctx, fn),
  };

  await app.register(cookie);
  app.decorateRequest("ctx", null as never);
  app.addHook("onRequest", async (req, reply) => {
    reply.headers({ "x-request-id": req.id, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" });
    const origin = req.headers.origin;
    if (!["GET", "HEAD"].includes(req.method) && origin && origin !== config.APP_ORIGIN)
      throw new HttpError(403, "bad_origin", "Origen no permitido.");
  });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof ZodError)
      return reply.code(400).send({ error: { code: "invalid", message: err.issues[0]?.message ?? "Datos no válidos." } });
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 413) return reply.code(413).send({ error: { code: "too_large", message: "El archivo supera el máximo de 20 MB." } });
    if (status && status < 500) return reply.code(status).send({ error: { code: "bad_request", message: "Solicitud no válida." } });
    req.log.error({ err }, "error no controlado");
    return reply.code(500).send({ error: { code: "internal", message: "Ocurrió un error interno.", requestId: req.id } });
  });

  app.get("/api/health", async () => { await pool.query("select 1"); return { ok: true, mode: config.INFERENCE_MODE }; });
  await app.register(async (r) => brandRoutes(r, brand), { prefix: "/api" });
  await app.register(async (r) => authRoutes(r, s), { prefix: "/api" });
  await app.register(async (r) => {
    r.addHook("onRequest", async (req) => { req.ctx = await loadSession(s, req); });
    r.get("/me", async (req) => {
      const { tokenHash: _, queryNano: __, ...me } = req.ctx;
      return { ...me, simulated: s.simulated, webSearch: !!s.web.search, ...(me.role === "root" && { queryNano: req.ctx.queryNano }) };
    });
    accountRoutes(r, s);
    chatRoutes(r, s);
    usageRoutes(r, s);
    fileRoutes(r, s);
    exportRoutes(r, s);
    reportRoutes(r, s);
    shareRoutes(r, s);
    assistantRoutes(r, s);
    await r.register(async (a) => {
      a.addHook("onRequest", async (req) => {
        if (req.ctx.role !== "admin" && req.ctx.role !== "root") throw new HttpError(403, "forbidden", "Requiere permisos de administrador.");
      });
      a.addHook("preValidation", async (req) => moneyIn(req.ctx, req.body));
      a.addHook("preSerialization", async (req, _reply, payload) => moneyOut(req.ctx, payload));
      adminRoutes(a, s);
      statsRoutes(a, s);
      assistantAdminRoutes(a, s);
    }, { prefix: "/admin" });
  }, { prefix: "/api" });

  if (config.WEB_DIST) {
    await app.register(fastifyStatic, { root: config.WEB_DIST });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api") ? reply.code(404).send({ error: { code: "not_found", message: "No encontrado." } }) : reply.sendFile("index.html"));
  }

  const sweep = () => runs.sweep().catch((err) => app.log.error({ err }, "falló la conciliación de reservas"));
  const timer = setInterval(sweep, 60_000).unref();
  const failed = (err: unknown) => app.log.error({ err }, "falló el mantenimiento de archivos");
  const clean = () => void maintain(pool, files, brand, failed).catch(failed);
  const first = setTimeout(clean, 20_000).unref(), cleaner = setInterval(clean, 3600_000).unref();
  app.addHook("onReady", async () => { await sweep(); });
  // preClose: los streams SSE abiertos terminan antes de que Fastify espere a las conexiones.
  app.addHook("preClose", async () => { clearInterval(timer); clearInterval(cleaner); clearTimeout(first); await runs.shutdown(); });
  app.addHook("onClose", async () => { await pool.end(); });
  app.decorate("services", s);
  return app;
}

/** Con varios departamentos se suman sus modelos; uno sin restricción permite todos. */
export function effectiveModels(own: string[] | null, departments: (string[] | null)[] | null): string[] | null {
  if (own) return own;
  if (!departments?.length || departments.includes(null)) return null;
  return [...new Set((departments as string[][]).flat())];
}

async function loadSession(s: Services, req: FastifyRequest): Promise<Ctx> {
  const token = req.cookies[SESSION_COOKIE];
  const deny = () => new HttpError(401, "unauthenticated", "Inicia sesión para continuar.");
  if (!token) throw deny();
  const tokenHash = hashToken(token);
  const session = await withScope(s.pool, { secret: tokenHash }, async (db) =>
    (await db.query("select user_id, tenant_id from sessions where token_hash=$1 and expires_at > now()", [tokenHash])).rows[0]);
  if (!session) throw deny();
  const scope = { tenantId: session.tenant_id, userId: session.user_id };
  const row = await withScope(s.pool, scope, async (db) =>
    (await db.query(
      `select m.role, m.allowed_models as "ownModels", u.name, u.email, t.name as org, t.query_nano as "queryNano", t.privacy->>'mode' as "privacyMode",
         t.web_allowed and m.web_allowed as "webAllowed", u.web_access as "webAccess",
         array(select department_id from department_members d where d.user_id=u.id order by d.created_at) as "departmentIds",
         (select json_agg(p.allowed_models) from department_members d join departments p on p.id=d.department_id where d.user_id=u.id) as "departmentModels"
       from memberships m join users u on u.id=m.user_id join tenants t on t.id=m.tenant_id
       where m.user_id=$1 and m.tenant_id=$2 and m.disabled_at is null`, [scope.userId, scope.tenantId])).rows[0]);
  if (!row) throw deny();
  const { ownModels, departmentModels, ...rest } = row;
  return { ...scope, tokenHash, ...rest, allowedModels: effectiveModels(ownModels, departmentModels) };
}
