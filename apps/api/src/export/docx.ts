import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { Brand } from "../brand.ts";
import { chartXml, workbook } from "../slides/pptx.ts";
import { plain, type Block, type Run } from "./blocks.ts";

export const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
/** Lejos de los identificadores que ya use la plantilla. */
const BULLET = 9001, NUMBERS = 9002, FIRST_LIST = 9100;

function run(r: Run, extra = ""): string {
  const props = `${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${r.bold ? "<w:b/><w:bCs/>" : ""}${r.italic ? "<w:i/><w:iCs/>" : ""}${r.strike ? "<w:strike/>" : ""}${r.href ? '<w:color w:val="0563C1"/>' : ""}${r.code ? '<w:sz w:val="20"/>' : ""}${r.href ? '<w:u w:val="single"/>' : ""}${extra}`;
  const body = r.text.split("\n").map((t, i) => `${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${xml(t)}</w:t>`).join("");
  const out = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${body}</w:r>`;
  return r.href ? `<w:fldSimple w:instr="${xml(` HYPERLINK "${r.href.replace(/["\\\s]/g, encodeURIComponent)}" `)}">${out}</w:fldSimple>` : out;
}
const runs = (list: Run[]) => list.map((r) => run(r)).join("");

function table(b: Extract<Block, { type: "table" }>, primary: string, width: number) {
  const n = b.head.length;
  // En unidades de Word: cada columna recibe al menos su palabra más larga y el resto se reparte según el contenido.
  const texts = b.head.map((h, i) => [h, ...b.rows.map((r) => r[i] ?? [])].map(plain)), pad = 260;
  const least = (px: number) => texts.map((t) => Math.min(width / 2, Math.max(4, ...t.flatMap((x) => x.split(/[\s]+/)).map((w) => w.length), ...t.filter((x) => x.length <= 14).map((x) => x.length)) * px + pad)), sum = (l: number[]) => l.reduce((a, c) => a + c, 0);
  // Con muchas columnas se reduce la letra antes que partir palabras.
  const size = [20, 18, 16, 15].find((s) => sum(least(s * 6.25)) <= width) ?? 14, px = size * 6.25, min = least(px), whole = b.rows.length <= 8;
  const want = texts.map((t) => Math.min(width * 0.6, Math.max(...t.map((x) => x.length)) * px + pad));
  const left = width - sum(min), extra = want.map((w, i) => Math.max(0, w - min[i]!) || 1);
  const cols = (left > 0 ? min.map((m, i) => m + (extra[i]! / sum(extra)) * left) : min.map((m) => (m / sum(min)) * width)).map(Math.floor);
  const cell = (c: Run[], i: number, head: boolean, odd: boolean, keep = false) => `<w:tc><w:tcPr><w:tcW w:w="${cols[i]}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${primary}"/>` : odd ? '<w:shd w:val="clear" w:color="auto" w:fill="F4F6F9"/>' : ""}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr>${keep ? "<w:keepNext/>" : ""}<w:spacing w:before="50" w:after="50"/><w:jc w:val="${b.align[i] ?? "left"}"/></w:pPr>${c.map((r) => run(head ? { ...r, bold: true, href: undefined } : r, head ? `<w:color w:val="FFFFFF"/><w:sz w:val="${size}"/>` : `<w:sz w:val="${size}"/>`).replace(/(<w:sz [^>]*>)<w:sz [^>]*>/, "$1")).join("")}</w:p></w:tc>`;
  const line = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="C9D0DA"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(line).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join("")}</w:tblGrid>`
    + `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${b.head.map((c, i) => cell(c, i, true, false, true)).join("")}</w:tr>`
    + b.rows.map((r, y) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: n }, (_, i) => cell(r[i] ?? [], i, false, y % 2 === 1, whole && y < b.rows.length - 1)).join("")}</w:tr>`).join("")
    + `</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr></w:p>`;
}

function body(blocks: Block[], primary: string, width: number) {
  let charts = 0;
  return blocks.map((b, at) => {
    switch (b.type) {
      case "heading": return `<w:p><w:pPr><w:pStyle w:val="AIWTitulo${b.level}"/></w:pPr>${runs(b.runs)}</w:p>`;
      case "paragraph": return `<w:p><w:pPr><w:pStyle w:val="${b.quote ? "AIWCita" : "AIWTexto"}"/></w:pPr>${runs(b.runs)}</w:p>`;
      case "item": return `<w:p><w:pPr><w:pStyle w:val="AIWLista"/><w:numPr><w:ilvl w:val="${b.level}"/><w:numId w:val="${b.ordered ? FIRST_LIST + b.list : BULLET}"/></w:numPr>${blocks[at + 1]?.type === "item" ? "" : '<w:spacing w:before="0" w:after="160"/>'}</w:pPr>${runs(b.runs)}</w:p>`;
      case "table": return table(b, primary, width);
      case "chart": { const id = ++charts, w = Math.round(width * 635 * 0.84); return `<w:p><w:pPr><w:spacing w:before="60" w:after="120"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${Math.round(w * 0.54)}"/><wp:docPr id="${9000 + id}" name="Gráfico ${id}" descr="${xml(`${b.chart.titulo}. ${b.chart.mensaje}`)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="aiChart${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`; }
      case "code": return `<w:p><w:pPr><w:pStyle w:val="AIWCodigo"/></w:pPr>${run({ text: b.text, code: true })}</w:p>`;
      case "rule": return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C9D0DA"/></w:pBdr><w:spacing w:before="0" w:after="160"/></w:pPr></w:p>';
    }
  }).join("");
}

const styles = (primary: string) => {
  const style = (id: string, name: string, ppr: string, rpr = "", extra = "") => `<w:style w:type="paragraph" w:customStyle="1" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const title = (n: number, size: number, before: number) => style(`AIWTitulo${n}`, `Institucional Título ${n}`, `<w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/>`,
    `<w:rFonts w:ascii="Roboto Condensed" w:hAnsi="Roboto Condensed" w:cs="Roboto Condensed"/><w:b/><w:bCs/><w:color w:val="${n === 3 ? "11181E" : primary}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`, '<w:next w:val="AIWTexto"/>');
  const text = '<w:sz w:val="22"/><w:szCs w:val="22"/>';
  return title(1, 36, 120) + title(2, 28, 280) + title(3, 24, 220)
    + style("AIWTexto", "Institucional Texto", '<w:spacing w:before="0" w:after="140" w:line="271" w:lineRule="auto"/>', text)
    + style("AIWLista", "Institucional Lista", '<w:spacing w:before="0" w:after="70" w:line="264" w:lineRule="auto"/>', text)
    + style("AIWCita", "Institucional Cita", `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${primary}"/></w:pBdr><w:spacing w:before="60" w:after="140"/><w:ind w:left="300"/>`, `<w:i/><w:iCs/>${text}`)
    + style("AIWCodigo", "Institucional Código", '<w:shd w:val="clear" w:color="auto" w:fill="F4F6F9"/><w:spacing w:before="60" w:after="140"/>', '<w:sz w:val="18"/>');
};
function numbering(blocks: Block[]) {
  const level = (i: number, fmt: string, text: string, font = "") => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 + i * 360}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
  const abstract = `<w:abstractNum w:abstractNumId="${BULLET}"><w:multiLevelType w:val="hybridMultilevel"/>${["•", "–", "•", "–"].map((t, i) => level(i, "bullet", t)).join("")}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="${NUMBERS}"><w:multiLevelType w:val="multilevel"/>${["decimal", "lowerLetter", "lowerRoman", "decimal"].map((f, i) => level(i, f, `%${i + 1}.`)).join("")}</w:abstractNum>`;
  const firsts = new Map<number, Extract<Block, { type: "item" }>>();
  for (const b of blocks) if (b.type === "item" && b.ordered && !firsts.has(b.list)) firsts.set(b.list, b);
  const nums = `<w:num w:numId="${BULLET}"><w:abstractNumId w:val="${BULLET}"/></w:num>` + [...firsts.values()].map((b) =>
    `<w:num w:numId="${FIRST_LIST + b.list}"><w:abstractNumId w:val="${NUMBERS}"/><w:lvlOverride w:ilvl="${b.level}"><w:startOverride w:val="${b.n}"/></w:lvlOverride></w:num>`).join("");
  return { abstract, nums };
}

/** Documento mínimo para cuando no hay membrete. */
function blank(): Record<string, Uint8Array> {
  const f = (s: string) => strToU8(HEAD + s), ct = "application/vnd.openxmlformats-officedocument.wordprocessingml", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return {
    "[Content_Types].xml": f(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${ct}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${ct}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${ct}.numbering+xml"/></Types>`),
    "_rels/.rels": f(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/_rels/document.xml.rels": f(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${rel}/numbering" Target="numbering.xml"/></Relationships>`),
    "word/styles.xml": f(`<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`),
    "word/numbering.xml": f(`<w:numbering ${W}></w:numbering>`),
    "word/document.xml": f(`<w:document ${W}><w:body><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  };
}

/** Escribe el contenido sobre el membrete: encabezados, pie, márgenes y sección quedan como están. */
export async function toDocx(blocks: Block[], brand: Brand): Promise<Buffer> {
  const template = brand.file("membrete.docx"), files = template ? unzipSync(template) : blank();
  const primary = brand.info.colors.primary.slice(1).toUpperCase();
  const edit = (path: string, fn: (s: string) => string) => { files[path] = strToU8(fn(strFromU8(files[path]!))); };
  const doc = strFromU8(files["word/document.xml"]!), from = doc.indexOf(">", doc.indexOf("<w:body")) + 1, to = doc.lastIndexOf("<w:sectPr"), section = doc.slice(to);
  const attr = (name: string) => Number(new RegExp(`w:${name}="(\\d+)"`).exec(section)?.[1] ?? 0);
  files["word/document.xml"] = strToU8(doc.slice(0, from) + body(blocks, primary, attr("w") - attr("left") - attr("right")) + section);
  edit("word/styles.xml", (s) => s.replace("</w:styles>", () => `${styles(primary)}</w:styles>`));
  const { abstract, nums } = numbering(blocks);
  // El esquema exige todas las definiciones antes de las listas.
  edit("word/numbering.xml", (s) => { const end = s.lastIndexOf("</w:abstractNum>"), at = end < 0 ? s.indexOf("</w:numbering>") : end + 16; const t = s.slice(0, at) + abstract + s.slice(at); const cut = t.lastIndexOf("</w:num>"), put = cut < 0 ? t.indexOf("</w:numbering>") : cut + 8; return t.slice(0, put) + nums + t.slice(put); });
  const charts = blocks.filter((b) => b.type === "chart");
  for (const [i, { chart }] of charts.entries()) {
    files[`word/charts/aiw${i + 1}.xml`] = strToU8(chartXml(chart, 0.68));
    files[`word/embeddings/aiw${i + 1}.xlsx`] = await workbook(chart);
    files[`word/charts/_rels/aiw${i + 1}.xml.rels`] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/aiw${i + 1}.xlsx"/></Relationships>`);
  }
  if (charts.length) {
    edit("word/_rels/document.xml.rels", (s) => s.replace("</Relationships>", `${charts.map((_, i) => `<Relationship Id="aiChart${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/aiw${i + 1}.xml"/>`).join("")}</Relationships>`));
    edit("[Content_Types].xml", (s) => s.replace(/(<Types[^>]*>)/, (t) => (s.includes('Extension="xlsx"') ? t : `${t}<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>`))
      .replace("</Types>", `${charts.map((_, i) => `<Override PartName="/word/charts/aiw${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("")}</Types>`));
  }
  delete files["docProps/thumbnail.emf"]; // miniatura de la plantilla vacía
  if (files["_rels/.rels"]) edit("_rels/.rels", (s) => s.replace(/<Relationship [^>]*thumbnail[^>]*\/>/, ""));
  return Buffer.from(zipSync(files as Zippable));
}
