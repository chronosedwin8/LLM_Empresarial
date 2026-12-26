import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { HttpError } from "../errors.ts";
import { imageFormat } from "../gateway/images.ts";
import { estimateTokens } from "../gateway/types.ts";
import type { Extracted } from "./extract-worker.ts";

export const MAX_FILE = 20 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 10;
const MAX_IMAGE = 3.75 * 1024 * 1024; // límites de Bedrock Converse
const MAX_NATIVE_PDF = 4.5 * 1024 * 1024;
const MAX_TEXT = 1_500_000;
export const IMAGE_TOKENS = 3000; // reservas conservadoras; el cobro final usa el consumo informado
const PAGE_TOKENS = 3000;
const TEXT_EXT = new Set(["txt", "md", "csv", "tsv", "json", "xml", "html", "yaml", "yml", "log", "sql", "js", "ts", "py", "css"]);

export interface Prepared { name: string; kind: "text" | "image" | "pdf"; format: string; pages: number | null; content: string; tokens: number }
const bad = (message: string) => new HttpError(415, "bad_file", message);

function sniff(b: Uint8Array) {
  const image = imageFormat(b);
  if (image) return image;
  const s = Buffer.from(b.buffer, b.byteOffset, Math.min(b.length, 16)).toString("latin1");
  if (s.startsWith("%PDF-")) return "pdf";
  if (s.startsWith("PK\x03\x04")) return "zip";
}

function extract(bytes: Uint8Array, format: string): Promise<Extracted> {
  return new Promise((ok, no) => {
    const w = new Worker(new URL("./extract-worker.ts", import.meta.url), { workerData: { bytes, format }, env: {}, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const fail = () => no(bad("No se pudo leer el archivo. Puede estar dañado, protegido con contraseña o ser demasiado grande."));
    const timer = setTimeout(() => void w.terminate(), 30_000);
    w.once("message", (m: Extracted) => { ok(m); void w.terminate(); });
    w.once("error", fail);
    w.once("exit", () => { clearTimeout(timer); fail(); });
  });
}

let active = 0;
/** Valida por contenido, no por la extensión ni por lo que diga el navegador. */
export async function prepare(rawName: string, bytes: Uint8Array): Promise<Prepared> {
  const name = rawName.replace(/[\u0000-\u001f\u007f<>"\\/]/g, "_").trim().slice(-150) || "archivo";
  const ext = name.toLowerCase().split(".").pop()!;
  if (!bytes.length) throw bad("El archivo está vacío.");
  const type = sniff(bytes);
  if (type && ["png", "jpeg", "gif", "webp"].includes(type)) {
    if (bytes.length > MAX_IMAGE) throw bad("Las imágenes pueden pesar hasta 3,75 MB.");
    return { name, kind: "image", format: type, pages: null, content: "", tokens: IMAGE_TOKENS };
  }
  if (ext === "doc" || ext === "xls" || ext === "ppt") throw bad(`El formato .${ext} es antiguo. Guárdalo como .${ext}x e inténtalo de nuevo.`);
  let result: Extracted, format = ext;
  if (type === "pdf" || (type === "zip" && ["docx", "xlsx", "pptx"].includes(ext))) {
    format = type === "pdf" ? "pdf" : ext;
    if (active >= 3) throw new HttpError(503, "busy", "Hay varios archivos en proceso. Inténtalo en unos segundos.");
    active++;
    try { result = await extract(bytes, format); } finally { active--; }
  } else if (!type && TEXT_EXT.has(ext)) {
    if (bytes.includes(0)) throw bad("El archivo no contiene texto legible.");
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
    result = { text, pages: null };
  } else throw bad("Formato no admitido. Usa PDF, Word, Excel, PowerPoint, CSV, texto o imágenes.");

  if (format === "pdf" && !result.text) {
    if (bytes.length > MAX_NATIVE_PDF) throw bad("Este PDF escaneado supera 4,5 MB. Divídelo o reduce su tamaño.");
    return { name, kind: "pdf", format, pages: result.pages, content: "", tokens: (result.pages ?? 1) * PAGE_TOKENS };
  }
  if (!result.text.trim()) throw bad("El archivo no contiene texto para analizar.");
  if (result.text.length > MAX_TEXT) throw bad("El archivo contiene demasiado texto. Divídelo en partes.");
  // PostgreSQL no admite NUL en texto.
  const content = result.text.replaceAll("\u0000", "");
  return { name, kind: "text", format, pages: result.pages, content, tokens: estimateTokens(content) + 20 };
}

/** Originales en disco local; la interfaz permite cambiar a S3 al desplegar. */
export class FileStore {
  root: string;
  constructor(root: string) { this.root = root; }
  #path(tenantId: string, id: string) { return join(this.root, tenantId, id); }
  async put(tenantId: string, id: string, bytes: Uint8Array) {
    await mkdir(join(this.root, tenantId), { recursive: true });
    await writeFile(this.#path(tenantId, id), bytes, { flag: "wx" });
  }
  get(tenantId: string, id: string): Promise<Uint8Array> { return readFile(this.#path(tenantId, id)); }
  /** Borra originales cuyo registro ya no existe. Ignora los recientes: pueden estar a medio guardar. */
  async prune(live: Set<string>) {
    for (const tenant of await readdir(this.root).catch(() => [] as string[]))
      for (const id of await readdir(join(this.root, tenant))) {
        const p = this.#path(tenant, id);
        if (!live.has(`${tenant}/${id}`) && (await stat(p)).mtimeMs < Date.now() - 3600_000) await rm(p, { force: true });
      }
  }
}
export const wrapFile = (name: string, content: string) =>
  `<archivo nombre="${name}">\n${content.replace(/<(\/?)archivo/gi, "‹$1archivo")}\n</archivo>`;
