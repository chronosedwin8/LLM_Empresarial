// Hilo aislado: un archivo malicioso o enorme no bloquea ni agota el proceso de la API.
import { parentPort, workerData } from "node:worker_threads";
import { strFromU8, unzipSync } from "fflate";

export interface Extracted { text: string; pages: number | null; title?: string; links?: { text: string; url: string }[] }
const { bytes, format } = workerData as { bytes: Uint8Array; format: string };
const MAX_UNZIPPED = 200 * 1024 * 1024;

function unzip(wanted: RegExp) {
  let total = 0, entries = 0;
  return unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      if (++entries > 10_000 || total > MAX_UNZIPPED) throw new Error("zip-bomb");
      return wanted.test(f.name);
    },
  });
}
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : (entities[name] ?? all));

/** Texto de WordprocessingML / DrawingML: párrafos en líneas y celdas separadas por "|". */
function officeText(xml: string, ns: "w" | "a") {
  const out: string[] = [];
  const re = new RegExp(`<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:(tab|br|cr)(?:\\s[^>]*)?/>|</${ns}:(p|tc|tr)>`, "g");
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out.push(decode(m[1]));
    else if (m[2]) out.push(m[2] === "tab" ? "\t" : "\n");
    else out.push(m[3] === "tc" ? "\u0001" : "\n");
  }
  return out.join("").replace(/\n*\u0001\n*/g, " | ").replace(/\n{3,}/g, "\n\n").trim();
}
const byNumber = (a: string, b: string) => parseInt(a.match(/(\d+)\.xml$/)![1]!) - parseInt(b.match(/(\d+)\.xml$/)![1]!);

async function xlsx() {
  unzip(/^$/); // valida tamaños antes de entregarlo a la librería
  const { default: Excel } = await import("exceljs");
  const book = new Excel.Workbook();
  await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const show = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (v instanceof Date) return v.toISOString().replace(/T00:00:00\.000Z$/, "").replace(/\.000Z$/, "");
    if (typeof v !== "object") return String(v);
    const o = v as { result?: unknown; formula?: string; sharedFormula?: string; richText?: { text: string }[]; text?: unknown; error?: string };
    if (o.formula || o.sharedFormula) return o.result === undefined ? `(fórmula sin calcular: =${o.formula ?? o.sharedFormula})` : show(o.result);
    if (o.richText) return o.richText.map((r) => r.text).join("");
    return o.error ?? show(o.text);
  };
  const sheets = book.worksheets.map((ws) => {
    const rows: string[] = [];
    ws.eachRow((row, n) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (c) => { cells.push(c.isMerged && c.master !== c ? "" : show(c.value).replace(/\s+/g, " ")); });
      rows.push(`${n}\t${cells.join("\t")}`);
    });
    return `## Hoja: ${ws.name}${ws.state === "visible" ? "" : " (oculta)"}\n(número de fila y celdas separadas por tabulador)\n${rows.join("\n")}`;
  });
  return { text: sheets.join("\n\n"), pages: sheets.length };
}

/** Texto principal de una página web, sin menús ni código. */
function page(): Extracted {
  const html = strFromU8(bytes).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|template|iframe|select)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const title = decode(/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const body = html.slice(Math.max(0, html.search(/<body\b/i))), lean = body.replace(/<(nav|footer|aside|header|form|button)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const text = (s: string) => decode(s.replace(/\s+/g, " ")
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => `\n\n${"#".repeat(+n)} `).replace(/<li\b[^>]*>/gi, "\n- ").replace(/<\/(?:td|th)\s*>/gi, " | ")
    .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li|\/tr|\/section|\/article|\/ul|\/ol|\/table|\/blockquote|\/pre|\/dd|\/dt)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, ""))
    .replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n(?:[-|\s]*\n)+/g, "\n\n").trim();
  const main = ["main", "article"].map((t) => new RegExp(`<${t}\\b[\\s\\S]*</${t}\\s*>`, "i").exec(lean)?.[0] ?? "").sort((a, b) => b.length - a.length)[0]!;
  const chosen = [main, lean, body].map(text).find((t, i, all) => t.length >= Math.min(400, all[2]!.length * 0.25)) ?? "";
  const links = new Map<string, string>();
  for (const m of (main || lean).matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]{0,400}?)<\/a\s*>/gi)) {
    const url = decode(m[1] ?? m[2] ?? "").trim(), label = text(m[3]!).replace(/\s+/g, " ").slice(0, 120);
    if (url && !/^(?:#|javascript:|mailto:|tel:)/i.test(url) && label.length > 3 && !links.has(url)) links.set(url, label);
    if (links.size >= 300) break;
  }
  return { text: chosen, title, pages: null, links: [...links].map(([url, label]) => ({ text: label, url })) };
}

async function run(): Promise<Extracted> {
  if (format === "page") return page();
  if (format === "xlsx") return xlsx();
  if (format === "docx") {
    const doc = unzip(/^word\/document\.xml$/)["word/document.xml"];
    if (!doc) throw new Error("sin documento");
    return { text: officeText(strFromU8(doc), "w"), pages: null };
  }
  if (format === "pptx") {
    const files = unzip(/^ppt\/slides\/slide\d+\.xml$/);
    const names = Object.keys(files).sort(byNumber);
    if (!names.length) throw new Error("sin diapositivas");
    return { text: names.map((n, i) => `## Diapositiva ${i + 1}\n${officeText(strFromU8(files[n]!), "a")}`).join("\n\n"), pages: names.length };
  }
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const useful = text.join("").replace(/\s/g, "").length;
  // Menos de ~20 caracteres por página: es un escaneo sin capa de texto.
  return { text: useful < text.length * 20 ? "" : text.map((t, i) => `## Página ${i + 1}\n${t}`).join("\n\n"), pages: text.length };
}
parentPort!.postMessage(await run());
