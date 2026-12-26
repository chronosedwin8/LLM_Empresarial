import sharp from "sharp";
import type { Brand } from "../brand.ts";
import type { Db } from "../db.ts";
import type { FileStore } from "../files/store.ts";
import { toHtml } from "./html.ts";
import { toPptx } from "./pptx.ts";
import { imageNames, parseDeck, type Deck, type Images } from "./schema.ts";

/** Dónde buscar las imágenes: solo entre lo que esta persona puede ver, y primero en la misma conversación. */
export interface Finder { store: FileStore; tx: <T>(fn: (db: Db) => Promise<T>) => Promise<T>; userId: string; messageId?: string }
async function loadImages(deck: Deck, f: Finder): Promise<Images> {
  const names = imageNames(deck).map((n) => n.toLowerCase()).slice(0, 20), found: Images = new Map();
  if (!names.length) return found;
  const rows = await f.tx(async (db) => (await db.query(
    `select distinct on (lower(a.name)) lower(a.name) as name, a.storage_key from attachments a
       left join lateral (select true as here from message_files x join messages m on m.id=x.message_id where x.file_id=a.id and m.conversation_id=(select conversation_id from messages where id=$2) limit 1) c on true
     where a.kind='image' and a.deleted_at is null and a.storage_key is not null and lower(a.name) = any($1) and (c.here or a.user_id=$3)
     order by lower(a.name), c.here nulls last, a.created_at desc`, [names, f.messageId ?? null, f.userId])).rows);
  for (const r of rows) try {
    // Tamaño de pantalla: una foto original haría el archivo inmanejable. También convierte WEBP, que PowerPoint no siempre abre.
    const { data, info } = await sharp(await f.store.get(r.storage_key)).rotate().resize({ width: 1600, height: 1200, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 84 }).toBuffer({ resolveWithObject: true });
    found.set(r.name, { bytes: data, format: "jpeg", width: info.width, height: info.height });
  } catch { /* imagen dañada: la diapositiva indica que no está disponible */ }
  return found;
}
export async function deckHtml(text: string, brand: Brand, f: Finder) { const deck = parseDeck(text); return deck && toHtml(deck, brand, await loadImages(deck, f)); }
export async function deckPptx(text: string, brand: Brand, f: Finder) { const deck = parseDeck(text); return deck && { title: deck.titulo, bytes: await toPptx(deck, brand, await loadImages(deck, f)) }; }
