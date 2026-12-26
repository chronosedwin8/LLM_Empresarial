import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Services } from "../app.ts";
import { HttpError, notFound } from "../errors.ts";
import { MAX_FILE, prepare } from "../files/files.ts";

export const fileColumns = "id, name, kind, format, size_bytes, pages, tokens";
const MAX_PENDING = 50;

export function fileRoutes(app: FastifyInstance, s: Services) {
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_FILE }, (_req, body, done) => done(null, body));
  app.post("/files", { bodyLimit: MAX_FILE }, async (req) => {
    const { name } = z.object({ name: z.string().min(1).max(500) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "invalid", "Falta el archivo.");
    const { tenantId, userId } = req.ctx;
    const pending = await s.tx(req, async (db) => (await db.query("select count(*)::int n from attachments where message_id is null")).rows[0].n);
    if (pending >= MAX_PENDING) throw new HttpError(429, "too_many", "Tienes demasiados archivos sin enviar.");
    const f = await prepare(name, req.body);
    const id = randomUUID();
    await s.files.put(tenantId, id, req.body);
    return s.tx(req, async (db) => (await db.query(
      `insert into attachments (id,tenant_id,user_id,name,kind,format,size_bytes,pages,content,tokens)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning ${fileColumns}`,
      [id, tenantId, userId, f.name, f.kind, f.format, (req.body as Buffer).length, f.pages, f.content, f.tokens])).rows[0]);
  });
  app.get("/files/:id", async (req, reply) => {
    const p = z.object({ id: z.uuid() }).parse(req.params);
    const f = await s.tx(req, async (db) => (await db.query("select name, kind, format from attachments where id=$1", [p.id])).rows[0]);
    if (!f) throw notFound();
    const image = f.kind === "image";
    return reply
      .type(image ? `image/${f.format}` : "application/octet-stream")
      .header("content-disposition", `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
      .header("cache-control", "private, max-age=3600")
      .send(await s.files.get(req.ctx.tenantId, p.id));
  });
  app.delete("/files/:id", async (req, reply) => {
    const p = z.object({ id: z.uuid() }).parse(req.params);
    await s.tx(req, (db) => db.query("delete from attachments where id=$1 and message_id is null", [p.id]));
    return reply.code(204).send();
  });
}
