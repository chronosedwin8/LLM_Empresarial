import { marked, type Token, type Tokens } from "marked";
import type { SlideOf } from "../slides/schema.ts";

export interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean; href?: string }
export type Block =
  | { type: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | { type: "paragraph"; runs: Run[]; quote?: boolean }
  /** `list` distingue listas numeradas, para que cada una empiece desde su número. */
  | { type: "item"; level: number; ordered: boolean; list: number; n: number; runs: Run[] }
  | { type: "table"; title: string; head: Run[][]; rows: Run[][][]; align: ("left" | "center" | "right" | null)[] }
  /** Solo lo crea el reporte de uso. Como un gráfico no se lee en voz alta ni se copia, siempre va junto a su tabla. */
  | { type: "chart"; chart: SlideOf<"grafico"> }
  | { type: "code"; text: string }
  | { type: "rule" };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: "\u00a0" };
/** Etiquetas de formato que se omiten; cualquier otra cosa entre «<>» es texto de la persona. */
const HTML = /^<(!--|\/?(a|abbr|b|big|center|code|del|details|div|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|s|small|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul)\b)/i;
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ENTITIES[k]!);
export const plain = (runs: Run[]) => runs.map((r) => r.text).join("");

function inline(tokens: Token[] | undefined, style: Omit<Run, "text"> = {}): Run[] {
  return (tokens ?? []).flatMap((t): Run[] => {
    const inner = (extra: Omit<Run, "text">) => inline((t as Tokens.Generic).tokens, { ...style, ...extra });
    switch (t.type) {
      case "strong": return inner({ bold: true });
      case "em": return inner({ italic: true });
      case "del": return inner({ strike: true });
      case "link": return inner(/^(https?:|mailto:)/i.test(t.href) ? { href: t.href } : {});
      case "codespan": return [{ ...style, text: decode(t.text), code: true }];
      case "br": return [{ ...style, text: "\n" }];
      case "image": return t.text ? [{ ...style, text: t.text }] : [];
      case "html": return /^<br\s*\/?>/i.test(t.raw) ? [{ ...style, text: "\n" }] : HTML.test(t.raw) ? [] : [{ ...style, text: t.raw }];
      default: return "tokens" in t && t.tokens ? inner({}) : [{ ...style, text: decode((t as Tokens.Text).text ?? "") }];
    }
  }).filter((r) => r.text);
}

/** Markdown a bloques comunes para Word, PDF y Excel. */
export function toBlocks(markdown: string): Block[] {
  const out: Block[] = [];
  let lists = 0, heading = "";
  const walk = (tokens: Token[], quote = false) => {
    for (const t of tokens) switch (t.type) {
      case "heading": { const runs = inline(t.tokens); heading = plain(runs); out.push({ type: "heading", level: Math.min(3, t.depth) as 1 | 2 | 3, runs }); break; }
      case "paragraph": case "text": { const runs = t.tokens ? inline(t.tokens) : [{ text: decode(t.text) }]; if (plain(runs).trim()) out.push({ type: "paragraph", runs, quote }); break; }
      case "blockquote": walk(t.tokens ?? [], true); break;
      case "list": list(t as Tokens.List, 0); break;
      case "table": { const x = t as Tokens.Table; out.push({ type: "table", title: heading, head: x.header.map((c) => inline(c.tokens)), rows: x.rows.map((r) => r.map((c) => inline(c.tokens))), align: x.align }); break; }
      case "html": { const text = decode(t.text.replace(/<br\s*\/?>/gi, "\n").replace(/<!--.*?-->|<\/?[a-z][^>]*>/gis, "")).trim(); if (text) out.push({ type: "paragraph", runs: [{ text }], quote }); break; }
      case "code": out.push({ type: "code", text: t.text }); break;
      case "hr": out.push({ type: "rule" }); break;
    }
  };
  const list = (l: Tokens.List, level: number) => {
    const id = ++lists;
    l.items.forEach((item, i) => {
      const nested: Tokens.List[] = [], runs: Run[] = item.task ? [{ text: item.checked ? "☑ " : "☐ " }] : [];
      for (const t of item.tokens) {
        if (t.type === "list") nested.push(t as Tokens.List);
        else if (t.type === "text" || t.type === "paragraph") { if (runs.length && !item.task) runs.push({ text: "\n" }); runs.push(...inline((t as Tokens.Text).tokens ?? [t])); }
        else if (t.type === "code") runs.push({ text: `\n${t.text}`, code: true });
      }
      out.push({ type: "item", level: Math.min(level, 3), ordered: l.ordered, list: id, n: (Number(l.start) || 1) + i, runs });
      for (const n of nested) list(n, level + 1);
    });
  };
  walk(marked.lexer(markdown, { gfm: true }));
  return out;
}

const INTRO = /^[¡\s]*(claro|por supuesto|con gusto|aquí|aqui|a continuación|listo|perfecto|entendido|te (dejo|comparto|presento|propongo)|este es|esta es|sure|here)\b/i;
const OUTRO = /(¿\s*(quieres|deseas|te gustaría|necesitas|prefieres|quisieras|hay algo)|\b(si (quieres|deseas|necesitas|prefieres)|puedo (ajustar|adaptar|cambiar|también)|avísame|dime si|házmelo saber))/i;
/** Quita lo que el asistente le dice a la persona («Claro, aquí tienes…», «¿Quieres que…?») y deja el documento. */
export function trimChat(blocks: Block[]): Block[] {
  let from = 0, to = blocks.length;
  const isTalk = (b: Block | undefined, re: RegExp) => b?.type === "paragraph" && !b.quote && plain(b.runs).length < 400 && re.test(plain(b.runs));
  if (blocks.length > 2 && isTalk(blocks[0], INTRO)) from = 1;
  while (to - from > 2 && isTalk(blocks[to - 1], OUTRO)) to--;
  while (from < to && blocks[from]!.type === "rule") from++;
  while (to > from && blocks[to - 1]!.type === "rule") to--;
  return blocks.slice(from, to);
}

/** Tabla a partir de un CSV, con el separador más frecuente en la primera línea. */
export function csvBlocks(text: string, title: string): Block[] {
  const first = text.split("\n", 1)[0]!, sep = [";", "\t", ","].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  const src = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep || c === "\n") { rows.at(-1)!.push(cell); cell = ""; if (c === "\n") rows.push([]); }
    else cell += c;
  }
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell);
  const table = rows.filter((r) => r.some((c) => c.trim())), width = Math.max(1, ...table.map((r) => r.length));
  const cells = table.map((r) => Array.from({ length: width }, (_, i) => [{ text: (r[i] ?? "").trim() }]));
  return cells.length ? [{ type: "table", title, head: cells[0]!, rows: cells.slice(1), align: Array(width).fill(null) }] : [];
}
