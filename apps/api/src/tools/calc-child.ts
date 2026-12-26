// Proceso aparte, sin variables de entorno: aquí corren las consultas que escribe el modelo. Si una se desborda, se mata el proceso.
import { DatabaseSync, constants } from "node:sqlite";
import { headerKind } from "../privacy.ts";
import { buildTables, describeTables, parseCsv, parseSheetText, type Cell, type Row, type Sheet, type Table } from "./tables.ts";

export interface Source { name: string; format: string; bytes?: Uint8Array; text?: string }
const MAX_ROWS = 300, MAX_CHARS = 18_000;
const db = new DatabaseSync(":memory:", { allowExtension: false });
const sensitive = new Map<string, string>();
/** Cantidades grandes que ya estaban en los archivos: podrían ser un teléfono o un documento. */
const original = new Set<number>();

async function sheetsOf(f: Source): Promise<Sheet[]> {
  if (f.format !== "xlsx") {
    let text = f.text ?? "";
    if (f.bytes) try { text = new TextDecoder("utf-8", { fatal: true }).decode(f.bytes); } catch { text = new TextDecoder("windows-1252").decode(f.bytes); }
    return [{ file: f.name, name: "", rows: parseCsv(text, f.format), broken: 0 }];
  }
  if (!f.bytes) return parseSheetText(f.name, f.text ?? "");
  const { default: Excel } = await import("exceljs");
  const book = new Excel.Workbook();
  await book.xlsx.load(f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer);
  return book.worksheets.map((ws) => {
    let broken = 0;
    const value = (v: any): Cell => {
      if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean" || v instanceof Date) return v ?? null;
      if (typeof v === "string") return v.trim() || null;
      if (v.error) { broken++; return null; }
      if ("formula" in v || "sharedFormula" in v) { if (v.result === undefined) { broken++; return null; } return value(v.result); }
      if (v.richText) return v.richText.map((r: { text: string }) => r.text).join("").trim() || null;
      return v.text === undefined ? null : value(v.text);
    };
    const rows: Row[] = [];
    ws.eachRow((row, n) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (c, i) => { cells[i - 1] = c.isMerged && c.master !== c ? null : value(c.value); });
      if (cells.some((c) => c !== null && c !== undefined)) rows.push({ n, cells: Array.from(cells, (c) => c ?? null) });
    });
    return { file: f.name, name: ws.name + (ws.state === "visible" ? "" : " (oculta)"), rows, broken };
  });
}

function load(tables: Table[]) {
  const quote = (s: string) => `"${s}"`;
  for (const t of tables) {
    // Sin tipo declarado: cada valor conserva el suyo y un texto no se convierte en número.
    db.exec(`create table ${quote(t.name)} (${t.columns.map((c) => quote(c.name)).join(",")})`);
    const insert = db.prepare(`insert into ${quote(t.name)} values (${t.columns.map(() => "?").join(",")})`);
    db.exec("begin");
    for (const r of t.rows) insert.run(...r);
    db.exec("commit");
    for (const r of t.rows) for (const v of r) if (typeof v === "number" && v >= 1e6) original.add(v);
    // Una consulta puede cambiar el título de la columna: se recuerda qué valores son datos personales.
    for (const [i, c] of t.columns.entries()) { const kind = headerKind(c.title); if (kind) for (const r of t.rows) if (r[i] !== null) sensitive.set(String(r[i]), kind); }
  }
}
const numbers = (name: string, result: (v: number[], arg?: number) => number | null) =>
  db.aggregate(name, { start: () => ({ v: [] as number[], arg: undefined as number | undefined }) as never, varargs: true, step: (acc: any, x: any, arg?: any) => { if (typeof x === "number") acc.v.push(x); acc.arg = arg; return acc; }, result: (acc: any) => result(acc.v, acc.arg) as never });
const percentile = (v: number[], p: number) => { if (!v.length) return null; v.sort((a, b) => a - b); const i = (v.length - 1) * Math.min(1, Math.max(0, p > 1 ? p / 100 : p)), lo = Math.floor(i); return v[lo]! + ((v[lo + 1] ?? v[lo]!) - v[lo]!) * (i - lo); };
function protect() {
  numbers("mediana", (v) => percentile(v, 0.5));
  numbers("median", (v) => percentile(v, 0.5));
  numbers("percentil", (v, p = 0.5) => percentile(v, p));
  numbers("desviacion", (v) => { if (v.length < 2) return null; const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); });
  db.function("sin_tildes", { deterministic: true }, (s) => (s === null ? null : String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()));
  db.exec("pragma hard_heap_limit=600000000; pragma temp_store=memory;");
  const allowed = new Set([constants.SQLITE_SELECT, constants.SQLITE_READ, constants.SQLITE_FUNCTION, constants.SQLITE_RECURSIVE]);
  db.setAuthorizer((action, _a, fn) => (allowed.has(action) && !(action === constants.SQLITE_FUNCTION && fn === "load_extension") ? constants.SQLITE_OK : constants.SQLITE_DENY));
}
/** Un total calculado de 10 dígitos se escribe con decimal para que no se confunda con una cédula o un celular. */
const figure = (v: number) => { const n = Number(v.toPrecision(14)); return Number.isInteger(n) && Math.abs(n) >= 1e6 && Math.abs(n) < 1e15 && !original.has(n) ? `${n}.0` : String(n); };
const tidy = (v: unknown) => (v === null ? "" : typeof v === "number" ? figure(v) : typeof v === "bigint" ? String(v) : v instanceof Uint8Array ? "(binario)" : String(v).replace(/\s+/g, " "));
function query(sql: string) {
  const statement = db.prepare(sql), columns = statement.columns().map((c) => c.name), lines: string[] = [], found = new Map<string, string>();
  statement.setReturnArrays(true);
  let size = 0, more = false;
  for (const r of statement.iterate() as unknown as Iterable<unknown[]>) {
    if (lines.length >= MAX_ROWS || size > MAX_CHARS) { more = true; break; }
    const cells = r.map(tidy);
    for (const c of cells) { const kind = sensitive.get(c); if (kind) found.set(c, kind); }
    const line = cells.map((c) => (c.length > 2000 ? `${c.slice(0, 2000)}…` : c)).join(" | ");
    lines.push(`${lines.length + 1} | ${line}`); size += line.length;
  }
  return { text: `n | ${columns.join(" | ")}\n${lines.join("\n") || "(sin filas)"}${more ? `\n(Hay más filas; solo se muestran ${lines.length}. Agrupa, filtra o usa limit y offset.)` : ""}`, rows: lines.length, more, sensitive: [...found] };
}

process.on("message", async (m: { id: number; files?: Source[]; sql?: string }) => {
  try {
    if (m.files) {
      const failed: string[] = [], sheets: Sheet[] = [];
      for (const f of m.files) try { sheets.push(...(await sheetsOf(f))); } catch { failed.push(f.name); }
      const tables = buildTables(sheets);
      load(tables); protect();
      process.send!({ id: m.id, ok: { schema: [describeTables(tables, headerKind), ...failed.map((n) => `No se pudo leer ${n} como tabla.`)].filter(Boolean).join("\n\n"), tables: tables.map((t) => t.name) } });
    } else process.send!({ id: m.id, ok: query(m.sql!) });
  } catch (err) { process.send!({ id: m.id, error: (err as Error).message.slice(0, 500) }); }
});
process.on("disconnect", () => process.exit());
