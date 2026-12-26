import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { SESSION_COOKIE, type Services } from "../app.ts";
import { AttemptLimiter, hashPassword, hashToken, newToken, verifyPassword } from "../auth.ts";
import { audit, withScope, type Db } from "../db.ts";
import { HttpError } from "../errors.ts";

const DAYS = 14;
export const password = z.string().min(12, "La contraseña debe tener al menos 12 caracteres.").max(200);
const email = z.string().trim().toLowerCase().pipe(z.email("Correo no válido."));

/** Cambia la contraseña propia y cierra las demás sesiones. */
export function accountRoutes(app: FastifyInstance, s: Services) {
  const limiter = new AttemptLimiter();
  /** Preferencia propia de internet. No concede nada que el administrador haya quitado. */
  app.patch("/me", (req) => {
    const b = z.object({ webAccess: z.boolean() }).parse(req.body);
    return s.tx(req, async (db) => { await db.query("update users set web_access=$2 where id=$1", [req.ctx.userId, b.webAccess]); return { webAccess: b.webAccess }; });
  });
  app.post("/me/password", async (req) => {
    const b = z.object({ current: z.string().max(200), next: password }).parse(req.body), { userId, tenantId, tokenHash } = req.ctx;
    if (limiter.blocked(userId)) throw new HttpError(429, "too_many", "Demasiados intentos. Espera unos minutos.");
    const stored = await s.tx(req, async (db) => (await db.query("select password_hash from users where id=$1", [userId])).rows[0]?.password_hash);
    if (!(await verifyPassword(b.current, stored))) { limiter.fail(userId); throw new HttpError(400, "bad_credentials", "La contraseña actual no es correcta."); }
    const hash = await hashPassword(b.next);
    await s.tx(req, async (db) => {
      await db.query("update users set password_hash=$2 where id=$1", [userId, hash]);
      await db.query("delete from sessions where user_id=$1 and token_hash<>$2", [userId, tokenHash]);
      await audit(db, { tenantId, userId }, "auth.password");
    });
    limiter.clear(userId);
    return { ok: true };
  });
}

export function authRoutes(app: FastifyInstance, s: Services) {
  const limiter = new AttemptLimiter();
  const byIp = new AttemptLimiter(50);

  async function openSession(db: Db, reply: FastifyReply, tenantId: string, userId: string) {
    const token = newToken();
    await db.query("select set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true)", [tenantId, userId]);
    await db.query("delete from sessions where user_id=$1 and expires_at < now()", [userId]);
    await db.query(`insert into sessions (token_hash,user_id,tenant_id,expires_at) values ($1,$2,$3, now() + interval '${DAYS} days')`, [hashToken(token), userId, tenantId]);
    reply.setCookie(SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "lax", secure: s.config.APP_ORIGIN.startsWith("https"), maxAge: DAYS * 86400 });
  }

  app.post("/login", async (req, reply) => {
    const body = z.object({ email, password: z.string().max(200) }).parse(req.body);
    const key = `${req.ip}|${body.email}`;
    if (limiter.blocked(key) || byIp.blocked(req.ip)) throw new HttpError(429, "too_many", "Demasiados intentos. Espera unos minutos.");
    const user = await withScope(s.pool, { secret: body.email }, async (db) =>
      (await db.query("select id, password_hash from users where email=$1", [body.email])).rows[0]);
    const ok = await verifyPassword(body.password, user?.password_hash);
    const membership = ok && await withScope(s.pool, { userId: user.id }, async (db) =>
      (await db.query("select tenant_id from memberships where user_id=$1 and disabled_at is null order by created_at limit 1", [user.id])).rows[0]);
    if (!membership) {
      limiter.fail(key); byIp.fail(req.ip);
      throw new HttpError(401, "bad_credentials", "Correo o contraseña incorrectos.");
    }
    limiter.clear(key);
    await withScope(s.pool, {}, async (db) => {
      await openSession(db, reply, membership.tenant_id, user.id);
      await audit(db, { tenantId: membership.tenant_id, userId: user.id }, "auth.login");
    });
    return { ok: true };
  });

  app.post("/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await withScope(s.pool, { secret: hashToken(token) }, (db) => db.query("delete from sessions where token_hash=$1", [hashToken(token)]));
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  const findInvite = async (db: Db, tokenHash: string) => {
    const inv = (await db.query("select * from invitations where token_hash=$1 and accepted_at is null and expires_at > now()", [tokenHash])).rows[0];
    if (!inv) throw new HttpError(404, "invalid_invite", "La invitación no existe o ya venció.");
    return inv;
  };
  app.get<{ Params: { token: string } }>("/invite/:token", async (req) => {
    const h = hashToken(req.params.token);
    const inv = await withScope(s.pool, { secret: h }, (db) => findInvite(db, h));
    return { email: inv.email };
  });
  app.post<{ Params: { token: string } }>("/invite/:token", async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(1, "Escribe tu nombre.").max(100), password }).parse(req.body);
    if (byIp.blocked(req.ip)) throw new HttpError(429, "too_many", "Demasiados intentos. Espera unos minutos.");
    const h = hashToken(req.params.token);
    const hash = await hashPassword(body.password);
    const wrong = await withScope(s.pool, { secret: h }, async (db) => {
      const { tenant_id: tenantId, email: mail } = await findInvite(db, h);
      await db.query("select set_config('app.tenant_id',$1,true), set_config('app.secret',$2,true)", [tenantId, mail]);
      const inv = (await db.query("update invitations set accepted_at=now() where token_hash=$1 and accepted_at is null returning *", [h])).rows[0];
      if (!inv) throw new HttpError(404, "invalid_invite", "La invitación ya fue utilizada.");
      let user = (await db.query("select id, password_hash from users where email=$1", [mail])).rows[0];
      // Cuenta existente en otra organización: debe demostrar que es suya.
      if (user && !(await verifyPassword(body.password, user.password_hash))) throw new HttpError(401, "bad_credentials", "Ese correo ya tiene cuenta. Usa su contraseña actual.");
      user ??= (await db.query("insert into users (email,name,password_hash) values ($1,$2,$3) returning id", [mail, body.name, hash])).rows[0];
      await db.query("insert into memberships (tenant_id,user_id,role) values ($1,$2,$3)", [tenantId, user.id, inv.role]);
      if (inv.department_id) await db.query("insert into department_members (tenant_id,department_id,user_id) values ($1,$2,$3)", [tenantId, inv.department_id, user.id]);
      await openSession(db, reply, tenantId, user.id);
      await audit(db, { tenantId, userId: user.id }, "auth.invite_accepted");
    }).catch((e) => e);
    if (wrong) { reply.clearCookie(SESSION_COOKIE, { path: "/" }); byIp.fail(req.ip); throw wrong; }
    return { ok: true };
  });
}
