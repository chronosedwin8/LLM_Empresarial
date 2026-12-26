import type { Brand } from "../brand.ts";
import { csvBlocks, plain, toBlocks, trimChat, type Block } from "./blocks.ts";
import { toDocx } from "./docx.ts";
import { toPdf } from "./pdf.ts";
import { toXlsx } from "./xlsx.ts";

export const FORMATS = ["docx", "pdf", "xlsx"] as const;
export type Format = (typeof FORMATS)[number];
export const fileSlug = (s: string) => s.normalize("NFC").replace(/[^\p{L}\d _-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70).trim();

/** `chat`: texto de una respuesta, del que se quitan los comentarios del asistente. */
export function blocksOf(content: string, format: string, name: string, chat = false): Block[] {
  if (format === "csv" || format === "tsv") return csvBlocks(content, name);
  if (format === "txt" || format === "log") return content.split(/\n{2,}/).filter((p) => p.trim()).map((text) => ({ type: "paragraph", runs: [{ text: text.trim() }] }));
  const blocks = toBlocks(content);
  return chat ? trimChat(blocks) : blocks;
}
export function titleOf(blocks: Block[], fallback: string) {
  const h = blocks.find((b) => b.type === "heading");
  return (h && fileSlug(plain(h.runs))) || fileSlug(fallback) || "Documento";
}
export async function exportBlocks(blocks: Block[], format: Format, title: string, brand: Brand): Promise<Buffer> {
  if (format === "docx") return toDocx(blocks, brand);
  if (format === "pdf") return toPdf(blocks, title, brand);
  return toXlsx(blocks, title, brand);
}
