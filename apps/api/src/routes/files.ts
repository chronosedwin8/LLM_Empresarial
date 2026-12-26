import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { audit } from "../db.ts";
import { HttpError, notFound } from "../errors.ts";
import { MAX_FILE, prepare } from "../files/files.ts";
import { removeFiles, saveFile } from "../files/library.ts";

const MAX_UPLOADS_PER_DAY = 300;
/** Grupos del filtro «Tipo»; lo que no esté en ninguno aparece en «Otros». */
export const TYPES: Record<string, string[]> = {
  image: ["png", "jpeg", "gif", "webp", "svg"], pdf: ["pdf"], word: ["docx"], sheet: ["xlsx", "csv", "tsv"], slides: ["pptx", "presentacion"], web: ["html", "htm", "css"],
  code: ["js", "jsx", "ts", "tsx", "vue", "py", "sql", "json", "xml", "yaml", "yml", "java", "c", "cpp", "cs", "php", "rb", "go", "rs", "kt", "swift", "r", "sh", "ps1", "bat", "bas", "vb", "ini", "toml"], text: ["txt", "md", "log"],
};
const id = z.object({ id: z.uuid() });
const PAGE = 48;

export function fileRoutes(app: FastifyInstance, s: Services) {
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_FILE }, (_req, body, done) => done(null, body));
  app.post("/files", { bodyLimit: MAX_FILE }, async (req) => {
    const { name } = z.object({ name: z.string().min(1).max(500) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "invalid", "Falta el archivo.");
    const { tenantId, userId } = req.ctx;
    const today = await s.tx(req, async (db) => (await db.query("select count(*)::int n from attachments where user_id=$1 and origin='upload' and created_at > now() - interval '1 day'", [userId])).rows[0].n);
    if (today >= MAX_UPLOADS_PER_DAY) throw new HttpError(429, "too_many", "Subiste demasiados archivos hoy. Inténtalo mañana.");
    const f = await prepare(name, req.body);
    return saveFile(s.files, (fn) => s.tx(req, fn), { ...f, tenantId, userId, origin: "upload", bytes: req.body });
  });

  app.get("/files", (req) => {
    const q = z.object({
      scope: z.enum(["mine", "shared"]).default("mine"), origin: z.enum(["upload", "generated"]).optional(), type: z.enum(["other", ...Object.keys(TYPES)]).optional(),
      format: z.string().max(20).optional(), q: z.string().trim().max(200).default(""), sort: z.enum(["recent", "name", "size"]).default("recent"), offset: z.coerce.number().int().min(0).max(100_000).default(0),
    }).parse(req.query);
    const mine = `a.deleted_at is null and (a.user_id = $1) = ${q.scope === "mine"}`;
    const order = { recent: "a.created_at desc, a.id", name: "lower(a.name), a.id", size: "a.size_bytes desc, a.id" }[q.sort];
    return s.tx(req, async (db) => {
      const files = (await db.query(
        `select a.id, a.name, a.kind, a.format, a.size_bytes, a.pages, a.tokens, a.origin, a.created_at, left(a.content, 400) as snippet, a.user_id=$1 as own, u.name as owner,
           c.id as conversation_id, c.title as conversation, a.user_id=$1 and exists (select 1 from shares s where s.file_id=a.id) as shared,
           a.created_at + make_interval(months => (select file_retention_months from tenants where id=$8)) as expires_at
         from attachments a join users u on u.id=a.user_id
         left join lateral (select c.id, c.title from message_files f join messages m on m.id=f.message_id join conversations c on c.id=m.conversation_id
           where f.file_id=a.id order by m.seq desc limit 1) c on true
         where ${mine} and ($2::text is null or a.origin=$2) and ($3::text[] is null or a.format = any($3)) and ($4::text[] is null or not a.format = any($4))
           and ($5::text is null or a.format=$5) and ($6='' or strpos(lower(a.name), lower($6)) > 0 or strpos(lower(a.content), lower($6)) > 0 or strpos(lower(coalesce(c.title,'')), lower($6)) > 0)
         order by ${order} limit ${PAGE + 1} offset $7`,
        [req.ctx.userId, q.origin ?? null, q.type && q.type !== "other" ? TYPES[q.type] : null, q.type === "other" ? Object.values(TYPES).flat() : null, q.format ?? null, q.q, q.offset, req.ctx.tenantId])).rows;
      const formats = (await db.query(`select a.format, count(*)::int as n from attachments a where ${mine} group by 1 order by 1`, [req.ctx.userId])).rows;
      return { files: files.slice(0, PAGE), more: files.length > PAGE, formats };
    });
  });
  /** Texto de un archivo y de los demás que se generaron con él, para que una página encuentre sus estilos. */
  app.get("/files/:id/text", async (req) => {
    const p = id.parse(req.params);
    const rows = await s.tx(req, async (db) => (await db.query(
      `select a.id, a.name, a.format, a.content from attachments a where a.deleted_at is null and a.kind='text' and (a.id=$1 or a.origin='generated' and exists
         (select 1 from message_files f join message_files g on g.message_id=f.message_id where f.file_id=$1 and g.file_id=a.id)) order by a.id=$1 desc limit 20`, [p.id])).rows);
    if (rows[0]?.id !== p.id) throw notFound();
    return rows;
  });
  app.get("/files/:id", async (req, reply) => {
    const p = id.parse(req.params);
    const f = await s.tx(req, async (db) => (await db.query("select name, kind, format, storage_key from attachments where id=$1 and deleted_at is null", [p.id])).rows[0]);
    if (!f?.storage_key) throw notFound();
    const image = f.kind === "image";
    return reply
      .type(image ? `image/${f.format}` : "application/octet-stream")
      .header("content-disposition", `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
      .header("cache-control", "private, max-age=3600")
      .send(Buffer.from(await s.files.get(f.storage_key)));
  });
  /** Quitar del mensaje un archivo recién subido: solo se borra si no se ha usado. */
  app.delete("/files/:id", async (req, reply) => { await removeFiles(s.pool, s.files, req.ctx, [id.parse(req.params).id], true); return reply.code(204).send(); });
  app.post("/files/delete", async (req) => {
    const b = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).parse(req.body);
    const deleted = await removeFiles(s.pool, s.files, req.ctx, b.ids);
    if (!deleted) throw notFound();
    await s.tx(req, (db) => audit(db, req.ctx, "file.delete", undefined, { count: deleted }));
    return { deleted };
  });
}
