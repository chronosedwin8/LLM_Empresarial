/*
 * Convierte hojas de cálculo y CSV en tablas con tipos: números con formato regional, fechas ISO y nombres de columna simples.
 * Lo que no se puede interpretar se informa (no se adivina), porque SQLite sumaría un texto como cero sin avisar.
 */
export type Cell = string | number | boolean | Date | null;
export interface Row { n: number; cells: Cell[] }
export interface Sheet { file: string; name: string; rows: Row[]; /** Celdas con fórmula sin resultado o con error. */ broken: number }
export interface Table { name: string; file: string; sheet: string; columns: { name: string; title: string; type: "número" | "fecha" | "texto"; note?: string }[]; rows: (string | number | null)[][]; notes: string[] }

export const isTable = (format: string) => ["xlsx", "csv", "tsv"].includes(format);
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const slug = (s: string, fallback: string) => { const x = plain(s).replace(/%/g, " porcentaje ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/, ""); return !x ? fallback : /^\d/.test(x) ? `c_${x}` : x; };
const RESERVED = new Set("select from where group order by table index values case when then else end join on as and or not null in is like between limit union all distinct having with to default check primary key unique set update delete insert into create drop fila".split(" "));
function unique(name: string, used: Set<string>) {
  let x = RESERVED.has(name) ? `${name}_` : name;
  for (let i = 2; used.has(x); i++) x = `${name}_${i}`;
  used.add(x);
  return x;
}

/** CSV según RFC 4180, con el separador que mejor divide las primeras líneas. */
export function parseCsv(text: string, format = "csv"): Row[] {
  const src = text.replace(/^\uFEFF/, ""), sample = src.split(/\r?\n/, 21).filter(Boolean);
  const score = (d: string) => { const n = sample.map((l) => l.replace(/"[^"]*"/g, "").split(d).length); const most = Math.max(...n); return most < 2 ? 0 : n.filter((x) => x === most).length * 100 + most; };
  const sep = format === "tsv" ? "\t" : [";", "\t", ",", "|"].map((d) => [d, score(d)] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: Row[] = [];
  let cells: Cell[] = [], at = 0, line = 1, start = 1;
  const end = () => { if (cells.some((c) => c !== null)) rows.push({ n: start, cells }); cells = []; start = line; };
  while (at <= src.length) {
    let value: string;
    if (src[at] === '"') {
      let out = ""; at++;
      for (;;) {
        const q = src.indexOf('"', at);
        if (q < 0) { out += src.slice(at); at = src.length; break; }
        out += src.slice(at, q);
        if (src[q + 1] === '"') { out += '"'; at = q + 2; } else { at = q + 1; break; }
      }
      line += out.split("\n").length - 1;
      while (at < src.length && src[at] !== sep && src[at] !== "\n") at++;
      value = out;
    } else {
      let e = at;
      while (e < src.length && src[e] !== sep && src[e] !== "\n") e++;
      value = src.slice(at, e); at = e;
    }
    value = value.trim();
    cells.push(value === "" ? null : value);
    if (at >= src.length) { end(); break; }
    if (src[at] === "\n") { line++; end(); }
    at++;
  }
  return rows;
}
/** Texto ya extraído de un Excel (documentos de un asistente, de los que no se conserva el original). */
export function parseSheetText(file: string, text: string): Sheet[] {
  return text.split(/^## Hoja: /m).slice(1).map((part) => {
    const lines = part.split("\n");
    return { file, name: lines[0]!, broken: 0, rows: lines.slice(2).flatMap((l) => { const [n, ...cells] = l.split("\t"); return /^\d+$/.test(n ?? "") ? [{ n: Number(n), cells: cells.map((c) => c || null) }] : []; }) };
  });
}

const blank = (c: Cell | undefined) => c === null || c === undefined || c === "";
const NUMBER = /^[-+(]?\s*(?:cop|usd|eur|\$|€)?\s*[-+]?\s*(\d[\d.,' \u00a0]*)\s*(%|cop|usd|eur|€|\$)?\s*\)?$/i;
const EMPTY = /^(?:-+|–|n\/?a|n\/?d|null|s\/?d|#[A-Z\/0!?]+)$/i;
type Style = "coma" | "punto";
/** Señales de cuál es el separador decimal. */
function evidence(v: string): Style | undefined {
  const d = NUMBER.exec(v)?.[1]?.trim();
  if (!d) return;
  const comma = d.lastIndexOf(","), dot = d.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) return comma > dot ? "coma" : "punto";
  if (comma >= 0) return d.indexOf(",") !== comma ? "punto" : /,\d{3}$/.test(d) ? undefined : "coma";
  if (dot >= 0) return d.indexOf(".") !== dot ? "coma" : /\.\d{3}$/.test(d) ? undefined : "punto";
}
function toNumber(v: string, style: Style) {
  const m = NUMBER.exec(v);
  if (!m) return;
  let d = m[1]!.replace(/[' \u00a0]/g, "");
  if (/^0\d/.test(d) && !/[.,]/.test(d)) return; // código, no cantidad
  if (d.replace(/\D/g, "").length > 15) return;
  d = style === "coma" ? d.replace(/\./g, "").replace(",", ".") : d.replace(/,/g, "");
  const n = Number(d);
  if (!Number.isFinite(n)) return;
  const signed = /^\s*\(.*\)\s*$/.test(v) || /^[^\d]*-/.test(v) ? -n : n;
  return m[2] === "%" ? Number((signed / 100).toPrecision(15)) : signed;
}
const DMY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/, ISO = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?.*)?$/;
const pad = (n: number | string) => String(n).padStart(2, "0");
function toDate(v: string, monthFirst: boolean) {
  const iso = ISO.exec(v), m = iso ?? DMY.exec(v);
  if (!m) return;
  const [y, mo, d] = iso ? [m[1]!, m[2]!, m[3]!] : [m[3]!.length === 2 ? `20${m[3]}` : m[3]!, monthFirst ? m[1]! : m[2]!, monthFirst ? m[2]! : m[1]!];
  const real = new Date(Date.UTC(+y, +mo - 1, +d));
  if (real.getUTCMonth() !== +mo - 1 || real.getUTCDate() !== +d) return;
  return `${y}-${pad(mo)}-${pad(d)}${m[4] ? ` ${pad(m[4])}:${m[5]}:${m[6] ?? "00"}` : ""}`;
}
const isoDate = (d: Date) => (Number.isNaN(d.getTime()) ? null : d.toISOString().replace("T00:00:00.000Z", "").replace("T", " ").replace(/\.\d+Z$/, ""));
const list = (rows: number[]) => `${rows.slice(0, 5).join(", ")}${rows.length > 5 ? "…" : ""}`;

/** Fila de títulos: la primera, entre las iniciales, casi tan ancha como la tabla y hecha de textos. */
function headerAt(rows: Row[]) {
  const top = rows.slice(0, 40), filled = (r: Row) => r.cells.filter((c) => !blank(c)).length, width = Math.max(0, ...top.map(filled));
  for (const [i, r] of rows.slice(0, 15).entries()) {
    const full = r.cells.filter((c) => !blank(c));
    if (full.length >= Math.max(1, width * 0.6) && full.every((c) => typeof c === "string" && !NUMBER.test(c) && !DMY.test(c) && !ISO.test(c) || (typeof c === "number" && c >= 1900 && c <= 2100 && Number.isInteger(c))) && full.some((c) => typeof c === "string")) return i;
  }
  return -1;
}

export function buildTables(sheets: Sheet[]): Table[] {
  const names = new Set<string>(), many = new Set(sheets.map((s) => s.file)).size > 1;
  return sheets.flatMap((s): Table[] => {
    if (!s.rows.length) return [];
    const single = sheets.filter((x) => x.file === s.file).length === 1, base = s.file.replace(/\.\w+$/, "");
    const name = unique(slug(single ? base : many ? `${base.slice(0, 20)} ${s.name}` : s.name, "tabla"), names);
    const h = headerAt(s.rows), titles = h < 0 ? [] : s.rows[h]!.cells, body = s.rows.slice(h + 1);
    if (!body.length) return [];
    const width = body.reduce((n, r) => Math.max(n, r.cells.length), titles.length), used = new Set(["fila"]), notes: string[] = [];
    if (h < 0) notes.push("No se reconoció una fila de títulos: las columnas se llaman col_a, col_b…");
    else if (h > 0) notes.push(`Los títulos están en la fila ${s.rows[h]!.n}. Antes dice: ${s.rows.slice(0, h).map((r) => r.cells.filter((c) => !blank(c)).map((c) => (c instanceof Date ? isoDate(c) : String(c))).join(" ")).join(" / ").slice(0, 300)}`);
    // Un separador dudoso (1.234) se interpreta según el resto del archivo; sin más señales, como miles.
    const votes = { coma: 0, punto: 0 };
    for (const r of body.slice(0, 2000)) for (const c of r.cells) if (typeof c === "string") { const e = evidence(c); if (e) votes[e]++; }
    const rows: Table["rows"] = body.map((r) => [r.n]), columns: Table["columns"] = [];
    for (let c = 0; c < width; c++) {
      const values = body.map((r) => r.cells[c] ?? null), title = blank(titles[c]) ? "" : String(titles[c]).trim();
      const present = values.filter((v) => !blank(v) && !(typeof v === "string" && EMPTY.test(v)));
      if (!present.length && !title) continue;
      const letter = c < 26 ? String.fromCharCode(97 + c) : `${String.fromCharCode(96 + Math.floor(c / 26))}${String.fromCharCode(97 + (c % 26))}`;
      const texts = present.filter((v): v is string => typeof v === "string"), numbers = present.filter((v) => typeof v === "number" || typeof v === "boolean").length, dates = present.filter((v) => v instanceof Date).length;
      const marks = { coma: 0, punto: 0 };
      for (const v of texts) { const e = evidence(v); if (e) marks[e]++; }
      const mixed = marks.coma > 0 && marks.punto > 0;
      const dubious = !marks.coma && !marks.punto && texts.some((v) => /^\D*\d{1,3}[.,]\d{3}\D*$/.test(v));
      const style: Style = marks.coma > marks.punto ? "coma" : marks.punto > marks.coma ? "punto" : dubious ? (votes.coma + votes.punto ? (votes.coma >= votes.punto ? "coma" : "punto") : texts.some((v) => /\.\d{3}\D*$/.test(v)) ? "coma" : "punto") : "coma";
      const code = /\b(?:codigo|cod|id|nit|cedula|documento|identificacion|telefono|celular|cuenta|placa|referencia|ref)\b/.test(plain(title));
      const parsed = code && texts.length ? [] : texts.map((v) => toNumber(v, style)), okNumbers = parsed.filter((n) => n !== undefined).length;
      const monthFirst = texts.some((v) => { const m = DMY.exec(v); return m && +m[2]! > 12; }) && !texts.some((v) => { const m = DMY.exec(v); return m && +m[1]! > 12; });
      const okDates = texts.filter((v) => toDate(v, monthFirst) !== undefined).length;
      const share = (n: number) => present.length > 0 && n / present.length >= 0.8;
      const type = share(dates + okDates) && dates + okDates >= numbers ? "fecha" : share(numbers + okNumbers) ? "número" : "texto";
      const odd: number[] = [];
      for (const [i, v] of values.entries()) {
        let out: string | number | null;
        if (blank(v) || (typeof v === "string" && EMPTY.test(v))) out = null;
        else if (v instanceof Date) out = isoDate(v);
        else if (typeof v === "boolean") out = v ? 1 : 0;
        else if (typeof v === "number") out = v;
        else { const x = type === "número" ? toNumber(v as string, style) : type === "fecha" ? toDate(v as string, monthFirst) : undefined; out = x ?? (v as string); if (x === undefined && type !== "texto") odd.push(rows[i]![0] as number); }
        rows[i]!.push(out);
      }
      const note = [
        odd.length ? `${odd.length} valores no son ${type === "número" ? "números" : "fechas"} (filas ${list(odd)})` : "",
        type === "número" && dubious && !mixed ? `«${texts.find((v) => /[.,]\d{3}\D*$/.test(v))}» se leyó como miles` : "",
        type === "número" && mixed ? "mezcla coma y punto decimal: revísala" : "",
        type === "número" && texts.some((v) => v.endsWith("%")) ? "los % están como fracción (15 % = 0.15)" : "",
      ].filter(Boolean).join("; ");
      columns.push({ name: unique(slug(title, `col_${letter}`), used), title, type, ...(note && { note }) });
    }
    if (!columns.length) return [];
    const totals = rows.filter((r) => r.slice(1).some((v) => typeof v === "string" && /^(?:sub|gran )?\s*total(?:es)?\b/i.test(v.trim()))).map((r) => r[0] as number);
    if (totals.length) notes.push(`Hay ${totals.length} filas de total o subtotal (filas ${list(totals)}): exclúyelas al sumar, con fila not in (…) o por su texto.`);
    if (s.broken) notes.push(`${s.broken} celdas tienen fórmulas sin calcular o con error y quedaron vacías.`);
    return [{ name, file: s.file, sheet: s.name, columns: [{ name: "fila", title: "", type: "número" }, ...columns], rows, notes }];
  });
}

const show = (v: unknown) => { const s = String(v).replace(/\s+/g, " "); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };
/** Lo que necesita el modelo para escribir la consulta: tablas, columnas, tipos y ejemplos. */
export function describeTables(tables: Table[], personal: (title: string) => unknown = () => false, max = 6000) {
  let out = "";
  for (const t of tables) {
    const lines = [`Tabla ${t.name}: ${t.file}${t.sheet ? `, hoja «${t.sheet}»` : ""}, ${t.rows.length} filas de datos.`, ...t.notes];
    for (const [i, c] of t.columns.entries()) {
      if (!i) continue;
      const seen = new Set<string>();
      if (personal(c.title)) seen.add("(datos personales)");
      else for (const r of t.rows) { if (r[i] !== null) seen.add(show(r[i])); if (seen.size >= 3) break; }
      lines.push(`- ${c.name} (${c.type})${c.title && plain(c.title) !== c.name.replaceAll("_", " ") ? ` «${show(c.title)}»` : ""}: ${[...seen].join(" | ") || "vacía"}${c.note ? `. Atención: ${c.note}` : ""}`);
    }
    const text = `${lines.join("\n")}\n\n`;
    if (out.length + text.length > max) { out += `Tabla ${t.name}: ${t.file}, hoja «${t.sheet}», ${t.rows.length} filas. Columnas: ${t.columns.map((c) => c.name).join(", ").slice(0, 400)}\n\n`; if (out.length > max * 1.5) break; } else out += text;
  }
  return out.trim();
}
