import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { HttpError, notFound } from "../errors.ts";
import { blocksOf, exportBlocks, FORMATS, titleOf } from "../export/index.ts";
import { extension } from "../files/creations.ts";
import { saveFile } from "../files/library.ts";
import { estimateTokens } from "../gateway/types.ts";

const MAX_CONTENT = 1_000_000;
const body = z.object({
  format: z.enum(FORMATS), messageId: z.uuid().optional(),
  /** Texto de un archivo abierto en la vista previa. */
  content: z.string().max(MAX_CONTENT).optional(), name: z.string().max(200).optional(),
}).refine((b) => !!b.messageId !== (b.content !== undefined), "Indica qué quieres descargar.");

export function exportRoutes(app: FastifyInstance, s: Services) {
  /** Convierte una respuesta o un documento en Word, PDF o Excel con la identidad de la organización. No usa ningún modelo. */
  app.post("/exports", async (req) => {
    const b = body.parse(req.body), { tenantId, userId } = req.ctx;
    const source = await s.tx(req, async (db) => {
      if (!b.messageId) return { content: b.content!, name: b.name ?? "Documento.md", saved: undefined };
      const m = (await db.query("select m.content, m.status, c.title from messages m join conversations c on c.id=m.conversation_id where m.id=$1 and m.role='assistant'", [b.messageId])).rows[0];
      if (!m) throw notFound();
      if (m.status === "streaming") throw new HttpError(409, "busy", "Espera a que termine la respuesta.");
      // La respuesta ya no cambia: si se descargó hoy, sirve el mismo archivo.
      const saved = (await db.query(
        `select a.id, a.name, a.kind, a.format, a.size_bytes from message_files f join attachments a on a.id=f.file_id
         where f.message_id=$1 and a.user_id=$2 and a.format=$3 and a.origin='generated' and a.deleted_at is null and a.created_at > now() - interval '1 day' order by a.created_at desc limit 1`, [b.messageId, userId, b.format])).rows[0];
      return { content: m.content as string, name: `${m.title}.md`, saved };
    });
    if (source.saved) return source.saved;
    const blocks = blocksOf(source.content.slice(0, MAX_CONTENT), extension(source.name), source.name.replace(/\.\w+$/, ""), !!b.messageId);
    if (!blocks.length) throw new HttpError(400, "empty", "No hay contenido para descargar.");
    if (b.format === "xlsx" && !blocks.some((x) => x.type === "table")) throw new HttpError(400, "no_table", "Para descargar en Excel hace falta al menos una tabla.");
    const title = titleOf(blocks, source.name.replace(/\.\w+$/, "")), bytes = await exportBlocks(blocks, b.format, title, s.brand);
    // El texto queda guardado para buscarlo en la biblioteca y para adjuntarlo a otro chat.
    return saveFile(s.files, (fn) => s.tx(req, fn), { tenantId, userId, messageId: b.messageId, name: `${title}.${b.format}`, kind: "text", format: b.format, origin: "generated", bytes, content: source.content, tokens: estimateTokens(source.content) + 20 });
  });
}
