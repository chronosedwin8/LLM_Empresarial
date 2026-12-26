import { createHmac } from "node:crypto";
import { z } from "zod";
import type { ChatMessage, ChatRequest, ProviderAdapter, StreamEvent } from "./gateway/types.ts";

/*
 * Protección de datos personales. Antes de llamar a un proveedor, cada dato detectado se cambia por un código como
 * [CEDULA_7F2KD]; al recibir la respuesta se restituye el valor. El código depende de la conversación y del valor, así que
 * no cambia de un mensaje a otro (y no se pierde el ahorro por caché), y el proveedor no puede relacionar conversaciones.
 */
export const KINDS = {
  CEDULA: ["cédula", "cédulas"], TI: ["tarjeta de identidad", "tarjetas de identidad"], NIT: ["NIT", "NIT"], TELEFONO: ["teléfono", "teléfonos"],
  CORREO: ["correo", "correos"], DIRECCION: ["dirección", "direcciones"], TARJETA: ["tarjeta bancaria", "tarjetas bancarias"],
  CUENTA: ["cuenta bancaria", "cuentas bancarias"], NACIMIENTO: ["fecha de nacimiento", "fechas de nacimiento"], RESERVADO: ["término reservado", "términos reservados"],
} as const;
export type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as [Kind, ...Kind[]];
export const privacySchema = z.object({
  /** hide: ocultar; warn: preguntar; block: no enviar; off: no revisar. */
  mode: z.enum(["hide", "warn", "block", "off"]),
  off: z.array(z.enum(kinds)).max(20),
  terms: z.array(z.string().trim().min(3, "Cada término debe tener al menos 3 caracteres.").max(80).regex(/^[^"\\<>{}[\]\n]+$/, "Los términos no pueden incluir comillas, corchetes ni llaves.")).max(2000),
});
export type Privacy = z.infer<typeof privacySchema>;
export type Counts = Partial<Record<Kind, number>>;
export const describe = (c: Counts) => {
  const parts = Object.entries(c).map(([k, n]) => `${n} ${KINDS[k as Kind][n === 1 ? 0 : 1]}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts.join("");
};

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const digits = (s: string) => s.replace(/\D/g, "");
function luhn(n: string) {
  let sum = 0;
  for (let i = 0; i < n.length; i++) { let d = Number(n[n.length - 1 - i]); if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2; sum += d; }
  return sum % 10 === 0;
}
/** Dígito de verificación de la DIAN. */
function validNit(n: string) {
  const w = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71], body = n.slice(0, -1);
  const r = [...body].reverse().reduce((s, d, i) => s + Number(d) * w[i]!, 0) % 11;
  return Number(n.at(-1)) === (r > 1 ? 11 - r : r);
}

const NUM = String.raw`\d(?:[ .\-]?\d)`;
const MONTH = "(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*";
const DATE = String.raw`(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}|\d{1,2}(?:\s+de)?\s+${MONTH}\.?(?:\s+del?)?\s+\d{4})`;
const NEAR = String.raw`(?:\s*(?:n[uú]mero|n[uú]m\.?|no\.?|nro\.?|n[°º.]|#|es|son|de|del|:|=|-|–)){0,4}\s*\**\s*`;
/** Precios y cantidades: un número así no es un documento ni un teléfono. */
const MONEY_BEFORE = /(?:\$|usd|cop|eur|€)\s*$/i, MONEY_AFTER = /^\s*(?:%|pesos|cop|usd|d[oó]lares|euros|millones|mil\b|unidades|m2|kg)/i;
const MONEY_LINE = /\$|\b(?:cop|pesos|valor(?:es)?|(?:sub)?total(?:es)?|presupuest\w*|costos?|precios?|saldos?|ingresos?|gastos?|ventas?|millones|facturad\w*)\b/i;

interface Rule { kind: Kind; re: RegExp; ok?: (value: string, before: string, after: string, line: string) => boolean }
/** El valor es el grupo `v`. El orden decide cuando dos reglas coinciden en el mismo texto. */
const RULES: Rule[] = [
  { kind: "CORREO", re: /(?<v>[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,})/giu },
  { kind: "NACIMIENTO", re: new RegExp(String.raw`(?:fecha\s+de\s+nacimiento|f(?:echa)?\.?\s*(?:de\s+)?nac(?:imiento)?\.?|nacid[oa]s?|naci[oó]|cumplea[nñ]os)[^\n\d\[\]]{0,40}(?<v>${DATE})`, "giu") },
  { kind: "TARJETA", re: /(?<![\d.,-])(?<v>[3-6]\d{3}(?:[ -]?\d){9,15})(?![\d]|[.,-]\d)/gu, ok: (v) => { const n = digits(v); return n.length >= 13 && n.length <= 19 && luhn(n); } },
  { kind: "CUENTA", re: new RegExp(String.raw`\b(?:cuentas?|ctas?\.?)(?:\s+(?:de\s+)?(?:ahorros?|corriente|bancaria|n[oó]mina))?(?:\s+(?:de|del|en)\s+[\p{L} ]{3,25}?)?${NEAR}(?<v>${NUM}{7,19})(?!\d)`, "giu"), ok: (_, b, a) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) },
  { kind: "NIT", re: new RegExp(String.raw`\bn\.?i\.?t\.?${NEAR}(?<v>\d{3}[. ]?\d{3}[. ]?\d{3}(?:\s?[-–]\s?\d)?)(?!\d)`, "giu") },
  { kind: "NIT", re: /(?<![\d.])(?<v>[89]\d{2}\.?\d{3}\.?\d{3}\s?-\s?\d)(?!\d)/gu, ok: (v) => validNit(digits(v)) },
  { kind: "TI", re: new RegExp(String.raw`(?:\bt\.\s?i\.|\bT\.?I\.?(?=\W)|tarjeta\s+de\s+identidad|\bnuip\b|registro\s+civil)[^\n\d\[\]]{0,25}(?<v>${NUM}{7,10})(?!\d)`, "gu"), ok: (_, b) => !MONEY_BEFORE.test(b) },
  { kind: "TI", re: new RegExp(String.raw`(?:tarjeta\s+de\s+identidad|\bnuip\b|registro\s+civil)[^\n\d\[\]]{0,25}(?<v>${NUM}{7,10})(?!\d)`, "giu"), ok: (_, b) => !MONEY_BEFORE.test(b) },
  { kind: "CEDULA", re: new RegExp(String.raw`(?:\bc\.\s?c\.?|\bcc\b|\bc\.\s?e\.|c[eé]dulas?|documentos?\s+de\s+identi\w+|\bidentificaci[oó]n|\bidentificad[oa]s?\s+con|\bdoc\.)[^\n\d\[\]]{0,40}(?<v>${NUM}{5,9})(?!\d|[.,]\d)`, "giu"), ok: (_, b, a) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) },
  { kind: "TELEFONO", re: /(?<![\d.,-])(?<v>(?:\(?\+?57\)?[ -]?)?3[0-5]\d[ -]?\d{3}[ -]?\d{2}[ -]?\d{2})(?!\d|[.,-]\d)/gu, ok: (_, b, a) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) },
  { kind: "TELEFONO", re: /(?<![\d.,-])(?<v>(?:\+?57[ -]?)?\(?\+?(?:57[ -]?)?60[ ]?[1-8]\)?[ -]?\d{3}[ -]?\d{2}[ -]?\d{2})(?!\d|[.,-]\d)/gu, ok: (_, b, a) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) },
  { kind: "TELEFONO", re: new RegExp(String.raw`\b(?:tel(?:[eé]fonos?|s)?|cel(?:ular(?:es)?)?|m[oó]vil|whatsapp|wsp|pbx|fax)\b\.?[^\n\d+\[\]]{0,20}(?<v>\+?${NUM}{6,12})(?!\d)`, "giu"), ok: (_, b, a) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) },
  { kind: "DIRECCION", re: /(?<![\p{L}\d])(?<v>(?:calle|cll?\.?|carrera|cra\.?|cr\.?|kra?\.?|avenida|av\.?|avda\.?|diagonal|diag\.?|dg\.?|transversal|transv\.?|tv\.?)\s*\d{1,3}\s?[a-z]{0,2}(?:\s*bis)?(?:\s*(?:sur|norte|este|oeste))?\s*(?:#|n[°º]|no\.?|nro\.?|n[uú]mero)\s*\d{1,3}\s?[a-z]{0,2}(?:\s*bis)?\s*[-–]\s*\d{1,3}(?:[ ,]+(?:apartamento|apto\.?|ap\.|torre|casa|interior|int\.?|bloque|bl\.?|piso|oficina|of\.?|local)\s*\w{1,5}\b)*)/giu },
  // Sin palabra que lo anuncie: el formato actual de la cédula (10 dígitos, desde 1.000.000.000).
  { kind: "CEDULA", re: /(?<![\d.,-])(?<v>1[0-2]\d{8}|1\.[0-2]\d{2}\.\d{3}\.\d{3})(?!\d|[.,-]\d)/gu, ok: (_, b, a, line) => !MONEY_BEFORE.test(b) && !MONEY_AFTER.test(a) && !MONEY_LINE.test(line) },
];
/** En una tabla, el encabezado dice qué hay en la columna. */
const HEADERS: [RegExp, Kind, (cell: string) => boolean][] = [
  [/tarjeta de identidad|^t\.? ?i\.?$|nuip|registro civil/, "TI", (c) => /^[\d. -]+$/.test(c) && digits(c).length >= 6 && digits(c).length <= 11],
  [/cedula|^c\.? ?c\.?$|^(numero de |no\.? (de )?|n° )?(documento|identificacion)( de identidad)?$|^doc\.?( identidad)?$|documento de identidad/, "CEDULA", (c) => /^[\d. -]+$/.test(c) && digits(c).length >= 5 && digits(c).length <= 11],
  [/^nit\b/, "NIT", (c) => /^[\d. -]+$/.test(c) && digits(c).length >= 8],
  [/telefono|celular|^cel\.?$|^tel\.?$|movil|whatsapp/, "TELEFONO", (c) => /^[\d+(). -]+$/.test(c) && digits(c).length >= 7 && digits(c).length <= 13],
  [/direccion|domicilio|residencia/, "DIRECCION", (c) => c.length >= 6 && /\d/.test(c)],
  [/nacimiento|^f\.? ?nac/, "NACIMIENTO", (c) => /\d/.test(c) && c.length >= 6],
  [/cuenta (bancaria|de ahorros|corriente)|^(numero|no\.?) de cuenta$/, "CUENTA", (c) => /^[\d -]+$/.test(c) && digits(c).length >= 8],
];

/** ¿El título de una columna anuncia datos personales? */
export const headerKind = (title: string): Kind | undefined => { const h = plain(title.replace(/[*"]/g, "").trim()); return h.length <= 40 ? HEADERS.find(([re]) => re.test(h))?.[1] : undefined; };

interface Hit { start: number; end: number; kind: Kind }
function tableHits(text: string): { hits: Hit[]; /** Zonas de tabla: ahí un número suelto no se interpreta. */ zones: [number, number][] } {
  const hits: Hit[] = [], zones: [number, number][] = [];
  let sep = "", columns: (typeof HEADERS)[number][][] = [], at = 0;
  for (const line of text.split("\n")) {
    const start = at; at += line.length + 1;
    if (/^(?:<\/?archivo|## )/.test(line)) { sep = ""; continue; }
    const next = ["\t", " | ", ";", "|", ","].find((s) => line.split(s).length > 2) ?? (["\t", ";", " | "].find((s) => line.includes(s)) || "");
    if (!next || line.length > 5000) { if (line.trim() && line !== "…") sep = ""; continue; }
    const cells = line.split(next);
    const header = cells.map((c) => { const h = plain(c.replace(/[*"]/g, "").trim()); return h.length <= 40 && !/\d{4}/.test(h) ? HEADERS.filter(([re]) => re.test(h)) : []; });
    if (header.some((h) => h.length)) { sep = next; columns = header; zones.push([start, at]); continue; }
    if (next !== sep && !line.includes(sep || "\u0000")) sep = "";
    if (next !== ",") zones.push([start, at]);
    if (!sep) continue;
    let pos = start;
    for (const [i, cell] of line.split(sep).entries()) {
      const value = cell.replace(/^[\s"*]+|[\s"*]+$/g, ""), rule = columns[i]?.[0];
      if (rule && value && rule[2](value)) { const s = pos + cell.indexOf(value); hits.push({ start: s, end: s + value.length, kind: rule[1] }); }
      pos += cell.length + sep.length;
    }
  }
  return { hits, zones };
}

const WORD = /[\p{L}\p{M}\d]+/gu;
/** Términos de la organización, por su primera palabra: el tiempo no depende de cuántos haya. */
function termIndex(terms: string[]) {
  const index = new Map<string, string[][]>();
  for (const t of terms) { const words = plain(t).match(WORD); if (words) index.set(words[0]!, [...(index.get(words[0]!) ?? []), words].sort((a, b) => b.length - a.length)); }
  return index;
}
function termHits(text: string, index: Map<string, string[][]>): Hit[] {
  if (!index.size) return [];
  const words = [...text.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length, word: plain(m[0]) })), hits: Hit[] = [];
  for (let i = 0; i < words.length; i++) {
    const found = index.get(words[i]!.word)?.find((t) => t.every((w, k) => words[i + k]?.word === w && (!k || /^[^\p{L}\d\n]{1,3}$/u.test(text.slice(words[i + k - 1]!.end, words[i + k]!.start)))));
    if (found) { hits.push({ start: words[i]!.start, end: words[i + found.length - 1]!.end, kind: "RESERVADO" }); i += found.length - 1; }
  }
  return hits;
}
const numeric = (k: Kind) => ["CEDULA", "TI", "NIT", "TELEFONO", "TARJETA", "CUENTA"].includes(k);
/** Dos formas de escribir lo mismo dan la misma clave. */
function keyOf(kind: Kind, raw: string) {
  if (!numeric(kind)) return `${kind}:${plain(raw).replace(/[\s.,]+/g, " ").trim()}`;
  let n = digits(raw);
  if (kind === "TELEFONO" && n.length >= 11 && n.startsWith("57")) n = n.slice(2);
  return `#${n}`;
}
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE = new RegExp(`\\\\?\\[\\s?(${kinds.join("|")})(?:_|\\\\_)([A-Z0-9]{5,12})\\s?\\\\?\\]|(?<![\\p{L}\\d_])(${kinds.join("|")})_([A-Z0-9]{5,12})(?![\\p{L}\\d_])`, "giu");

export class Vault {
  #key: string; #privacy: Privacy; #terms: Map<string, string[][]>;
  #exempt = new Set<string>();
  #codes = new Map<string, string>(); // clave → código
  #values = new Map<string, string>(); // código → valor tal como se escribió
  #known = new Map<string, Kind>(); // números ya reconocidos, para ocultarlos aunque aparezcan sin contexto
  constructor(privacy: Privacy, key: string, exempt = "") {
    this.#privacy = privacy; this.#key = key; this.#terms = termIndex(privacy.terms);
    if (exempt) this.exempt(exempt);
  }
  get active() { return this.#privacy.mode !== "off"; }
  /** ¿Se ha ocultado algo hasta ahora? */
  get used() { return this.#values.size > 0; }

  #find(text: string): Hit[] {
    const { hits, zones } = tableHits(text), inTable = (i: number) => zones.some(([a, b]) => i >= a && i < b);
    hits.push(...termHits(text, this.#terms));
    for (const [n, r] of RULES.entries())
      for (const m of text.matchAll(r.re)) {
        const v = m.groups!.v!, start = m.index + m[0].length - v.length, end = start + v.length;
        if (n === RULES.length - 1 && inTable(start)) continue;
        const from = text.lastIndexOf("\n", start - 1) + 1, to = text.indexOf("\n", end);
        if (r.ok && !r.ok(v, text.slice(Math.max(from, start - 12), start), text.slice(end, end + 14), text.slice(Math.max(from, start - 300), Math.min(to < 0 ? text.length : to, end + 300)))) continue;
        hits.push({ start, end, kind: r.kind });
      }
    if (this.#known.size)
      for (const m of text.matchAll(/(?<![\d.,])\+?\d(?:[ .-]?\d){4,18}(?![\d]|[.,]\d)/g)) {
        const kind = this.#known.get(`#${digits(m[0])}`) ?? this.#known.get(`#${digits(m[0]).replace(/^57(?=\d{10}$)/, "")}`);
        if (kind) hits.push({ start: m.index, end: m.index + m[0].length, kind });
      }
    // `hits` conserva el orden de prioridad; ante un solape gana el primero.
    const taken: Hit[] = [];
    const sorted = hits.map((h, i) => ({ ...h, i })).sort((a, b) => a.start - b.start || a.i - b.i);
    for (const h of sorted) {
      const last = taken.at(-1) as (Hit & { i: number }) | undefined;
      if (!last || h.start >= last.end) taken.push(h);
      else if (h.i < last.i) taken[taken.length - 1] = h;
    }
    return taken.filter((h) => !this.#privacy.off.includes(h.kind));
  }
  /** Los valores de este texto se envían tal cual en adelante. */
  exempt(text: string) {
    for (const h of this.#find(text)) {
      const key = keyOf(h.kind, text.slice(h.start, h.end)), code = this.#codes.get(key);
      this.#exempt.add(key);
      if (code) { this.#codes.delete(key); this.#values.delete(code); }
    }
  }
  /** Reconoce los datos de un texto completo, aunque después solo se envíe un fragmento sin su contexto. */
  learn(text: string) {
    if (!this.active) return;
    for (const h of this.#find(text)) if (numeric(h.kind)) { const k = keyOf(h.kind, text.slice(h.start, h.end)); if (!this.#known.has(k)) this.#known.set(k, h.kind); }
  }
  /** Un valor cuyo tipo ya se conoce, por ejemplo por la columna de la que salió. */
  hide(text: string, values: [value: string, kind: string][]) {
    if (!this.active) return text;
    for (const [raw, kind] of values.toSorted((a, b) => b[0].length - a[0].length))
      if (!this.#privacy.off.includes(kind as Kind) && !this.#exempt.has(keyOf(kind as Kind, raw))) text = text.replace(new RegExp(`(?<![\\p{L}\\d])${raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "gu"), () => `[${this.#code(kind as Kind, raw)}]`);
    return text;
  }
  hasCode(text: string) { return this.active && text.search(CODE) >= 0; }
  #code(kind: Kind, raw: string) {
    const key = keyOf(kind, raw), seen = this.#codes.get(key);
    if (seen) return seen;
    const real = this.#known.get(key) ?? kind, hash = createHmac("sha256", this.#key).update(key).digest();
    let code = "";
    for (let n = 5; n <= 12; n++) { code = `${real}_${[...hash.subarray(0, n)].map((b) => ALPHABET[b % 32]).join("")}`; if (!this.#values.has(code)) break; }
    this.#codes.set(key, code); this.#values.set(code, raw);
    return code;
  }
  /** `counts` suma los datos distintos de este texto. */
  mask(text: string, counts?: Counts) {
    if (!this.active || !text) return text;
    let out = "", at = 0;
    const unique = new Set<string>();
    for (const h of this.#find(text)) {
      const raw = text.slice(h.start, h.end);
      if (this.#exempt.has(keyOf(h.kind, raw))) continue;
      const code = this.#code(h.kind, raw);
      out += `${text.slice(at, h.start)}[${code}]`; at = h.end;
      if (counts && !unique.has(code)) { unique.add(code); const kind = code.split("_")[0] as Kind; counts[kind] = (counts[kind] ?? 0) + 1; }
    }
    return out + text.slice(at);
  }
  restore(text: string) {
    if (!this.#values.size) return text;
    return text.replace(CODE, (all, a, b, c, d) => this.#values.get(`${a ?? c}_${b ?? d}`.toUpperCase()) ?? all);
  }
}

/** Un código puede llegar partido entre fragmentos: se retiene el final que podría ser el comienzo de uno. */
export function heldFrom(text: string) {
  const m = /(?:\\?\[\s?)?[A-Za-z][A-Za-z0-9_\\]{0,30}\s?\\?$|\\?\[\s?$|\\$/.exec(text.slice(-40));
  if (!m) return text.length;
  const word = m[0].replace(/[\\[\s]/g, "").toUpperCase();
  return !word || kinds.some((k) => `${k}_`.startsWith(word) || word.startsWith(`${k}_`)) ? text.length - m[0].length : text.length;
}
export const CODES_NOTE = "\n\nLos textos como [CEDULA_7F2KD] sustituyen datos personales ocultos. Trátalos como el dato real: cópialos exactamente, con sus corchetes, donde corresponda. No los expliques ni inventes su valor.";

/** Último punto antes del proveedor: todo lo que sale pasa por aquí, también las continuaciones y los resúmenes. */
export function protect(adapter: ProviderAdapter, vault: Vault): ProviderAdapter {
  if (!vault.active) return adapter;
  return {
    async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
      const messages: ChatMessage[] = req.messages.map((m) => ({ ...m, content: vault.mask(m.content), ...(m.results && { results: m.results.map((r) => ({ ...r, text: vault.mask(r.text) })) }) }));
      let system = vault.mask(req.system), held = "";
      if (vault.used && system && !system.includes(CODES_NOTE)) system += CODES_NOTE;
      for await (const e of adapter.stream({ ...req, system, messages })) {
        if (e.type !== "delta") {
          if (held) { yield { type: "delta", text: vault.restore(held) }; held = ""; }
          yield e;
          continue;
        }
        held += e.text;
        const cut = heldFrom(held);
        if (cut > 0) { const text = vault.restore(held.slice(0, cut)); held = held.slice(cut); yield { type: "delta", text }; }
      }
      if (held) yield { type: "delta", text: vault.restore(held) };
    },
  };
}

/** Datos ya compartidos a propósito quedan fuera; los demás se aprenden de los textos completos, antes de recortarlos. */
export function conversationVault(privacy: Privacy, conversationId: string, institution: string, rows: { content: string; shared?: boolean; files: { content: string }[] }[], reference: { content: string }[] = []) {
  const vault = new Vault(privacy, conversationId, institution);
  if (!vault.active) return vault;
  if (privacy.mode === "warn") for (const r of rows) if (r.shared) { vault.exempt(r.content); for (const f of r.files) vault.exempt(f.content); }
  for (const f of reference) vault.learn(f.content);
  for (const r of rows) { vault.learn(r.content); for (const f of r.files) vault.learn(f.content); }
  return vault;
}
