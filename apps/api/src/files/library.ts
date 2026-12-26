import { randomUUID } from "node:crypto";
import type pg from "pg";
import { withScope, type Db } from "../db.ts";
import { estimateTokens } from "../gateway/types.ts";
import { deckHtml } from "../slides/index.ts";
import type { Brand } from "../brand.ts";
import { extension, extract, isFile, SLIDES } from "./creations.ts";
import { fileKey, type FileStore } from "./store.ts";

export interface NewFile {
  tenantId: string; userId: string; messageId?: string; name: string; kind: "text" | "image" | "pdf"; format: string; origin: "upload" | "generated";
  bytes: Uint8Array; pages?: number | null; content?: string; tokens: number; at?: Date;
}
/** Guarda el original y su registro. Si el registro falla, no deja el original suelto. */
export async function saveFile(store: FileStore, tx: <T>(fn: (db: Db) => Promise<T>) => Promise<T>, f: NewFile) {
  const id = randomUUID(), key = fileKey({ ...f, id });
  await store.put(key, f.bytes);
  try {
    return await tx(async (db) => {
      const row = (await db.query(
        `insert into attachments (id,tenant_id,user_id,name,kind,format,size_bytes,pages,content,tokens,origin,storage_key,created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,coalesce($13,now())) returning id, name, kind, format, size_bytes, pages, tokens, origin`,
        [id, f.tenantId, f.userId, f.name, f.kind, f.format, f.bytes.length, f.pages ?? null, (f.content ?? "").replaceAll("\u0000", ""), f.tokens, f.origin, key, f.at ?? null])).rows[0];
      if (f.messageId) await linkFiles(db, f.tenantId, f.messageId, [id]);
      return row;
    });
  } catch (err) { await store.delete(key).catch(() => {}); throw err; }
}
export const linkFiles = (db: Db, tenantId: string, messageId: string, ids: string[]) =>
  db.query(
    `insert into message_files (tenant_id,message_id,file_id,position)
     select $1::uuid, $2::uuid, a.id, x.n + (select count(*) from message_files where message_id=$2) from unnest($3::uuid[]) with ordinality x(id,n)
     join attachments a on a.id=x.id where a.deleted_at is null on conflict do nothing`, [tenantId, messageId, ids]);

/** Convierte en archivos los bloques de código de una respuesta terminada. */
export async function extractCreations(pool: pg.Pool, store: FileStore, brand: Brand, m: { tenantId: string; ownerId: string; userId: string; id: string }) {
  const scope = { tenantId: m.tenantId, userId: m.userId }, owner = { tenantId: m.tenantId, userId: m.ownerId };
  // Se marca antes de empezar para que dos tareas simultáneas no dupliquen archivos.
  const row = await withScope(pool, owner, async (db) => (await db.query("update messages set extracted_at=now() where id=$1 and extracted_at is null returning content, created_at", [m.id])).rows[0]);
  // Quien preguntó pudo perder el acceso al chat compartido.
  if (!row || !(await withScope(pool, scope, (db) => db.query("select 1 from messages where id=$1", [m.id]))).rowCount) return;
  let saved = 0;
  try {
    for (const c of extract(row.content).filter((x) => isFile(x) && x.text.trim())) {
      // De una presentación se guarda el archivo listo para presentar; su contenido queda como texto para buscarla y corregirla.
      const slides = c.kind === "slides", html = slides ? await deckHtml(c.text, brand, { store, tx: (fn) => withScope(pool, scope, fn), userId: m.userId, messageId: m.id }) : undefined;
      if (slides && !html) continue;
      const bytes = Buffer.from(html ?? c.text, "utf8");
      await saveFile(store, (fn) => withScope(pool, scope, fn), { ...scope, messageId: m.id, name: c.name, kind: "text", format: slides ? SLIDES : extension(c.name), origin: "generated", bytes, content: c.text, tokens: estimateTokens(c.text) + 20, at: row.created_at });
      saved++;
    }
  } catch (err) {
    if (!saved) await withScope(pool, owner, (db) => db.query("update messages set extracted_at=null where id=$1", [m.id]));
    throw err;
  }
}

/** Borra de la biblioteca: el registro queda como «eliminado» para no romper las conversaciones; el contenido, no. */
export async function removeFiles(pool: pg.Pool, store: FileStore, scope: { tenantId: string; userId: string }, ids: string[], unusedOnly = false) {
  const rows = await withScope(pool, scope, async (db) => {
    const gone = (await db.query(
      `update attachments a set deleted_at=now(), content='' where id = any($1::uuid[]) and user_id=$2 and deleted_at is null
         and (not $3 or not exists (select 1 from message_files mf where mf.file_id=a.id)) returning id, storage_key`, [ids, scope.userId, unusedOnly])).rows;
    await db.query("delete from shares where file_id = any($1::uuid[])", [gone.map((r) => r.id)]);
    return gone;
  });
  for (const r of rows) await purge(pool, store, { ...scope, id: r.id, key: r.storage_key }).catch(() => {}); // la tarea periódica lo reintenta
  return rows.length;
}
async function purge(pool: pg.Pool, store: FileStore, f: { tenantId: string; userId: string; id: string; key: string | null }) {
  if (!f.key) return;
  await store.delete(f.key);
  await withScope(pool, f, (db) => db.query("update attachments set storage_key=null where id=$1", [f.id]));
}

/** Tarea periódica: vencidos según la política, borrados pendientes y respuestas sin convertir en archivos. */
export async function maintain(pool: pg.Pool, store: FileStore, brand: Brand, onError: (err: unknown) => void) {
  const each = async (sql: string, fn: (r: any) => Promise<unknown>) => { for (const r of (await pool.query(sql)).rows) await fn(r).catch(onError); };
  await each("select * from expired_files()", (r) => removeFiles(pool, store, { tenantId: r.tenant_id, userId: r.user_id }, [r.id]));
  await each("select * from purgeable_files()", (r) => purge(pool, store, { tenantId: r.tenant_id, userId: r.user_id, id: r.id, key: r.storage_key }));
  await each("select * from pending_extractions()", (r) => extractCreations(pool, store, brand, { tenantId: r.tenant_id, ownerId: r.owner_id, userId: r.user_id, id: r.id }));
}
