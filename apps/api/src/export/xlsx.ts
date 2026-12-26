import ExcelJS from "exceljs";
import type { Brand } from "../brand.ts";
import { plain, type Block } from "./blocks.ts";

type Value = { value: string | number | Date; format?: string };
/** Convierte lo que inequívocamente es número, porcentaje, dinero o fecha. Ante la duda, lo deja como texto. */
export function parseCell(text: string, us = false): Value {
  const t = text.replace(/\u00a0/g, " ").trim();
  const day = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t), iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (day || iso) {
    const [y, m, d] = day ? [+day[3]!, +day[2]!, +day[1]!] : [+iso![1]!, +iso![2]!, +iso![3]!], date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? { value: date, format: "dd/mm/yyyy" } : { value: t };
  }
  const m = /^([-−(])?\s*(US\$|USD|COP|EUR|\$|€)?\s*([-−])?\s*(\d[\d.,]*)\s*(%|USD|COP|EUR|€)?\s*\)?$/i.exec(t);
  if (!m) return { value: t };
  const digits = m[4]!, sign = m[1] || m[3] ? -1 : 1;
  // Ceros a la izquierda o demasiadas cifras: es un código, no una cantidad.
  if (/^0\d/.test(digits) || digits.replace(/\D/g, "").length > 15) return { value: t };
  const [thousands, decimal] = us ? [",", "."] : [".", ","];
  const grouped = new RegExp(`^\\d{1,3}(\\${thousands}\\d{3})+(\\${decimal}\\d+)?$`), simple = new RegExp(`^\\d+(\\${decimal}\\d+)?$`);
  let n: string;
  if (grouped.test(digits)) n = digits.replaceAll(thousands, "").replace(decimal, ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits) && (digits.match(/,/g)!.length > 1 || digits.includes("."))) n = digits.replaceAll(",", "");
  else if (!us && /^\d+,\d{3}$/.test(digits)) return { value: t }; // «1,234» puede ser mil o uno con decimales
  else if (simple.test(digits)) n = digits.replace(decimal, ".");
  else if (/^\d+\.\d{1,2}$/.test(digits)) n = digits;
  else return { value: t };
  const places = Math.min(6, n.split(".")[1]?.length ?? 0), zeros = places ? `.${"0".repeat(places)}` : "";
  const unit = (m[2] ?? (m[5] === "%" ? "" : m[5]) ?? "").toUpperCase(), code = unit === "$" ? '"$" ' : unit ? `"${unit}" ` : "";
  if (m[5] === "%") return { value: (sign * Number(n)) / 100, format: `0${zeros}%` };
  // Sin separador de miles en el original (años, cédulas) no se añade.
  return { value: sign * Number(n), format: `${code}${code || digits.length !== n.length || digits.includes(thousands) ? "#,##0" : "0"}${zeros}` };
}

export async function toXlsx(blocks: Block[], title: string, brand: Brand): Promise<Buffer> {
  const book = new ExcelJS.Workbook(), primary = `FF${brand.info.colors.primary.slice(1).toUpperCase()}`;
  book.creator = brand.info.name || "AI Workspace";
  const logo = brand.file("logo.png"), image = logo && book.addImage({ base64: logo.toString("base64"), extension: "png" }), used = new Set<string>();
  const tables = blocks.filter((b) => b.type === "table");
  for (const [i, t] of tables.entries()) {
    const base = (t.title || (tables.length > 1 ? `Tabla ${i + 1}` : title)).replace(/[\\/?*[\]:']/g, " ").replace(/\s+/g, " ").trim().slice(0, 28) || `Tabla ${i + 1}`;
    let name = base; for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 26)} ${n}`;
    used.add(name.toLowerCase());
    const top = image === undefined ? 3 : 6;
    const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: top, showGridLines: false }], pageSetup: { orientation: t.head.length > 5 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${top}:${top}` } });
    if (image !== undefined) { sheet.addImage(image, { tl: { col: 0.1, row: 0.2 }, ext: { width: 113, height: 78 } }); for (let r = 1; r <= 4; r++) { sheet.getRow(r).height = 17; } }
    const heading = sheet.getCell(top - 1, 1);
    heading.value = t.title || title; heading.font = { name: "Calibri", size: 14, bold: true, color: { argb: primary } };
    sheet.getRow(top - 1).height = 24;
    const us = t.head.map((_, c) => t.rows.some((r) => /\d,\d{3}\.\d|\d,\d{3},\d{3}/.test(plain(r[c] ?? []))));
    const width = t.head.map((h) => plain(h).length);
    const border = { style: "thin" as const, color: { argb: "FFC9D0DA" } }, edges = { top: border, left: border, bottom: border, right: border };
    t.head.forEach((h, c) => {
      const cell = sheet.getCell(top, c + 1);
      cell.value = plain(h); cell.font = { bold: true, color: { argb: "FFFFFFFF" } }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: primary } };
      cell.alignment = { vertical: "middle", wrapText: true }; cell.border = edges;
    });
    t.rows.forEach((r, y) => t.head.forEach((_, c) => {
      const cell = sheet.getCell(top + 1 + y, c + 1), v = parseCell(plain(r[c] ?? []), us[c]);
      cell.value = v.value; if (v.format) cell.numFmt = v.format; // un texto que empieza por «=» se guarda como texto, nunca como fórmula
      if (r[c]?.length && r[c]!.every((x) => x.bold)) cell.font = { bold: true };
      cell.alignment = { vertical: "top", wrapText: typeof v.value === "string" }; cell.border = edges;
      if (y % 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F6F9" } };
      width[c] = Math.max(width[c]!, ...plain(r[c] ?? []).split("\n").map((l) => l.length));
    }));
    const wide = width.map((w, c) => Math.min(48, Math.max(c ? 11 : 16, w + 3)));
    wide.forEach((w, c) => { sheet.getColumn(c + 1).width = w; });
    // Excel no ajusta solo el alto de las filas con texto en varias líneas.
    [t.head, ...t.rows].forEach((r, y) => { const lines = Math.max(1, ...r.map((c, i) => plain(c).split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / (wide[i]! - 2))), 0))); sheet.getRow(top + y).height = Math.min(400, lines * 15 + (y ? 1 : 5)); });
    if (t.rows.length) sheet.autoFilter = { from: { row: top, column: 1 }, to: { row: top + t.rows.length, column: t.head.length } };
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
