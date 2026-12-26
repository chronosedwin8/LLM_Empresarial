/*
 * Presentaciones: el modelo escribe el contenido en JSON y la aplicación pone el diseño.
 * Lo que llega de un modelo puede venir incompleto, con otros nombres o cortado: aquí se recupera todo lo aprovechable, nunca se falla por una diapositiva.
 */
export interface Point { texto: string; detalle: string }
export interface Group { titulo: string; texto: string; puntos: Point[] }
export const CHARTS = ["barras", "barras_horizontales", "lineas", "dona"] as const;
export type ChartKind = (typeof CHARTS)[number];
interface Base { titulo: string; notas: string }
export type Slide = Base & (
  | { tipo: "portada" | "seccion" | "cierre"; subtitulo: string }
  | { tipo: "puntos"; puntos: Point[]; destacado: string }
  | { tipo: "columnas" | "comparacion"; columnas: Group[]; conclusion: string }
  | { tipo: "cifras"; cifras: { valor: string; etiqueta: string; detalle: string }[] }
  | { tipo: "tabla"; encabezados: string[]; filas: string[][] }
  | { tipo: "grafico"; grafico: ChartKind; categorias: string[]; series: { nombre: string; valores: (number | null)[] }[]; unidad: string; mensaje: string }
  | { tipo: "linea_tiempo"; hitos: { fecha: string; titulo: string; detalle: string }[] }
  | { tipo: "proceso"; pasos: { titulo: string; detalle: string }[] }
  | { tipo: "cita"; texto: string; autor: string }
  | { tipo: "imagen"; imagen: string; texto: string; puntos: Point[] }
  | { tipo: "pregunta"; opciones: string[]; correcta: number; explicacion: string }
  | { tipo: "tarjetas"; tarjetas: { frente: string; reverso: string }[] }
  | { tipo: "pestanas"; pestanas: Group[] });
export type SlideOf<T extends Slide["tipo"]> = Extract<Slide, { tipo: T }>;
export interface Deck { titulo: string; diapositivas: Slide[] }

/** Instrucciones para el modelo. Solo viajan cuando se pide o se corrige una presentación. */
export const DECK_PROMPT = ` Si piden una presentación o diapositivas, escribe SOLO el contenido: la aplicación pone el diseño institucional, la interactividad y la descarga en HTML y PowerPoint. No escribas HTML ni menciones JSON. Responde con una frase breve y un bloque así, con cada diapositiva en su propia línea:
\`\`\`presentacion
{"titulo":"Título general","diapositivas":[
{"tipo":"portada","titulo":"","subtitulo":"","notas":""},
{"tipo":"cierre","titulo":"","subtitulo":"","notas":""}
]}
\`\`\`
Tipos y campos, además de "titulo" y "notas":
portada, seccion, cierre: subtitulo
puntos: puntos [{"texto","detalle"}] de 3 a 5; destacado (opcional)
columnas o comparacion: columnas, dos de {"titulo","puntos":[""]}; conclusion
cifras: cifras [{"valor","etiqueta","detalle"}] de 2 a 4
tabla: encabezados [""]; filas [[""]], hasta 5 columnas y 7 filas
grafico: grafico (barras, barras_horizontales, lineas o dona); categorias [""]; series [{"nombre","valores":[0]}], hasta 4; unidad; mensaje (la conclusión)
linea_tiempo: hitos [{"fecha","titulo","detalle"}] de 3 a 6
proceso: pasos [{"titulo","detalle"}] de 3 a 5
cita: texto, autor
imagen: imagen (nombre exacto de una imagen disponible); texto o puntos
pregunta: opciones [""] de 2 a 4; correcta (número de la opción, desde 1); explicacion. La pregunta va en "titulo"
tarjetas: tarjetas [{"frente","reverso"}] de 3 a 6
pestanas: pestanas [{"titulo","texto","puntos":[""]}] de 2 a 4
Reglas: varía los tipos según el contenido; títulos de hasta 60 caracteres que digan la idea; puntos de hasta 12 palabras; en "notas", lo que dirá el orador en 2 a 4 frases; incluye al menos una pregunta o unas tarjetas cuando ayuden a participar. Empieza con portada y termina con cierre. Usa solo cifras, citas y fechas que estén en la conversación o en los archivos: no las inventes y, si faltan, omite esa diapositiva. Para corregir una presentación, devuelve el bloque completo con el cambio.`;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
/** Quita el Markdown que algunos modelos dejan dentro de los textos. */
const str = (v: unknown, max = 400): string => {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v !== "string") return "";
  const s = v.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/^\s*(?:[-•*]|#{1,6})\s+/, "").replace(/[ \t]+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, "")}…` : s;
};
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const get = (o: Raw, ...names: string[]) => { for (const n of names) if (o[n] !== undefined && o[n] !== null) return o[n]; };
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(/\n+/) : []);
const point = (v: unknown): Point => (isObject(v) ? { texto: str(get(v, "texto", "titulo", "text", "punto"), 220), detalle: str(get(v, "detalle", "descripcion", "subtexto"), 260) } : { texto: str(v, 260), detalle: "" });
const points = (v: unknown) => list(v).map(point).map((p) => (p.texto ? p : { texto: p.detalle, detalle: "" })).filter((p) => p.texto);
const group = (v: unknown): Group => (isObject(v) ? { titulo: str(get(v, "titulo", "nombre"), 80), texto: str(get(v, "texto", "contenido", "detalle"), 600), puntos: points(get(v, "puntos", "items")).slice(0, 7) } : { titulo: "", texto: str(v, 600), puntos: [] });
const pair = (v: unknown, a: string[], b: string[], c: string[] = []) => (isObject(v) ? [str(get(v, ...a), 160), str(get(v, ...b), 260), str(get(v, ...c), 220)] : [str(v, 160), "", ""]) as [string, string, string];
const number = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !/\d/.test(v)) return null;
  let s = v.replace(/[^\d.,-]/g, "");
  if (/,\d{1,2}$/.test(s) || (s.includes(".") && s.lastIndexOf(",") > s.lastIndexOf("."))) s = s.replaceAll(".", "").replace(",", ".");
  else s = /^-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replaceAll(".", "") : s.replaceAll(",", "");
  const n = Number(s); return Number.isFinite(n) ? n : null;
};
/** Todo el texto de una diapositiva que no se entendió, para no perderlo. */
const rescue = (v: unknown, key = ""): string[] => (typeof v === "string" ? (["tipo", "titulo", "notas"].includes(key) ? [] : [str(v, 260)]) : Array.isArray(v) ? v.flatMap((x) => rescue(x)) : isObject(v) ? Object.entries(v).flatMap(([k, x]) => rescue(x, k)) : []).filter(Boolean);

const ALIAS: Record<string, Slide["tipo"]> = {
  titulo: "portada", inicio: "portada", separador: "seccion", contenido: "puntos", lista: "puntos", vinetas: "puntos", agenda: "puntos", dos_columnas: "columnas", datos: "cifras", indicadores: "cifras", metricas: "cifras",
  chart: "grafico", grafica: "grafico", cronologia: "linea_tiempo", linea_de_tiempo: "linea_tiempo", timeline: "linea_tiempo", pasos: "proceso", quiz: "pregunta", tarjeta: "tarjetas", tabs: "pestanas", gracias: "cierre", final: "cierre", foto: "imagen",
};
const split = <T>(items: T[], size: number): T[][] => {
  if (items.length <= size) return [items];
  const parts = Math.ceil(items.length / size), each = Math.ceil(items.length / parts); // reparto parejo: nada de una diapositiva con un solo punto
  return Array.from({ length: parts }, (_, i) => items.slice(i * each, (i + 1) * each)).filter((p) => p.length);
};

/** Una diapositiva del modelo puede dar varias: si trae demasiado contenido se reparte. */
function normalize(raw: unknown): Slide[] {
  if (!isObject(raw)) { const t = str(raw); return t ? [{ tipo: "puntos", titulo: "", notas: "", puntos: [{ texto: t, detalle: "" }], destacado: "" }] : []; }
  const name = plain(str(get(raw, "tipo", "type"))), tipo = (ALIAS[name] ?? name) as Slide["tipo"];
  const titulo = str(get(raw, "titulo", "title", "encabezado"), 140), base = { titulo, notas: str(get(raw, "notas", "notes"), 2000) };
  /** Las notas van solo en la primera parte. */
  const parts = <T>(items: T[], size: number, make: (part: T[]) => object): Slide[] => split(items, size).map((p, i) => ({ ...base, tipo, titulo: i ? `${titulo} (continuación)` : titulo, notas: i ? "" : base.notas, ...make(p) }) as unknown as Slide);
  const fallback = (): Slide[] => {
    const found = rescue(raw).map((texto) => ({ texto, detalle: "" }));
    if (!found.length) return titulo ? [{ ...base, tipo: "seccion", subtitulo: "" }] : [];
    return split(found, 6).map((puntos, i) => ({ ...base, tipo: "puntos", titulo: i ? `${titulo} (continuación)` : titulo, notas: i ? "" : base.notas, puntos, destacado: "" }));
  };
  switch (tipo) {
    case "portada": case "seccion": case "cierre": return [{ ...base, tipo, subtitulo: str(get(raw, "subtitulo", "texto", "mensaje"), 240) }];
    case "puntos": {
      const puntos = points(get(raw, "puntos", "items", "contenido", "texto")), destacado = str(raw.destacado, 240);
      return puntos.length ? parts(puntos, 6, (p) => ({ puntos: p, destacado: p.at(-1) === puntos.at(-1) ? destacado : "" })) : fallback();
    }
    case "columnas": case "comparacion": {
      const given = list(raw.columnas).length ? list(raw.columnas) : [raw.izquierda, raw.derecha].filter(Boolean);
      const columnas = given.map(group).filter((c) => c.titulo || c.texto || c.puntos.length).slice(0, 3);
      return columnas.length > 1 ? [{ ...base, tipo, columnas, conclusion: str(get(raw, "conclusion", "destacado"), 240) }] : fallback();
    }
    case "cifras": {
      const cifras = list(get(raw, "cifras", "datos", "items")).filter(isObject).map((c) => ({ valor: str(get(c, "valor", "cifra", "numero"), 18), etiqueta: str(get(c, "etiqueta", "titulo", "texto"), 90), detalle: str(get(c, "detalle", "descripcion"), 160) })).filter((c) => c.valor);
      return cifras.length ? parts(cifras, 4, (p) => ({ cifras: p })) : fallback();
    }
    case "tabla": {
      const rows = list(get(raw, "filas", "rows"));
      let encabezados = list(get(raw, "encabezados", "columnas", "headers")).map((x) => str(isObject(x) ? get(x, "titulo", "nombre") : x, 80));
      const objects = rows.filter(isObject);
      if (!encabezados.length && objects.length) encabezados = Object.keys(objects[0]!);
      const cells = rows.map((r) => (Array.isArray(r) ? r : isObject(r) ? encabezados.map((h) => r[h] ?? r[plain(h)] ?? "") : [r]).map((c) => str(c, 180)));
      const width = Math.min(7, Math.max(encabezados.length, ...cells.map((r) => r.length), 0));
      const fill = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
      return cells.length && width > 1 ? parts(cells.map(fill), 8, (filas) => ({ encabezados: fill(encabezados), filas })) : fallback();
    }
    case "grafico": {
      const kind = plain(str(get(raw, "grafico", "tipo_grafico", "clase")));
      const grafico: ChartKind = kind.includes("horizontal") ? "barras_horizontales" : /linea|area/.test(kind) ? "lineas" : /dona|torta|circular|pastel|pie/.test(kind) ? "dona" : "barras";
      let series = list(raw.series).filter(isObject).map((s) => ({ nombre: str(get(s, "nombre", "name", "etiqueta"), 60), valores: list(get(s, "valores", "datos", "data", "values")).map(number) }));
      if (!series.length && Array.isArray(raw.valores)) series = [{ nombre: "", valores: raw.valores.map(number) }];
      const categorias = list(get(raw, "categorias", "etiquetas", "labels")).map((c) => str(c, 60)).slice(0, 24);
      series = series.filter((s) => s.valores.some((v) => v !== null)).slice(0, 4).map((s) => ({ ...s, valores: categorias.map((_, i) => s.valores[i] ?? null) }));
      if (categorias.length < 2 || !series.length) return fallback();
      const dona = grafico === "dona" && series.length === 1 && categorias.length <= 5 && series[0]!.valores.every((v) => (v ?? 0) >= 0);
      return [{ ...base, tipo, grafico: grafico === "dona" && !dona ? "barras" : grafico, categorias, series: dona ? series.slice(0, 1) : series, unidad: str(raw.unidad, 20), mensaje: str(get(raw, "mensaje", "conclusion", "destacado"), 260) }];
    }
    case "linea_tiempo": {
      const hitos = list(get(raw, "hitos", "eventos", "items")).map((h) => { const [f, t, d] = pair(h, ["fecha", "ano", "momento"], ["titulo", "texto", "evento"], ["detalle", "descripcion"]); return { fecha: f.slice(0, 40), titulo: t, detalle: d }; }).filter((h) => h.fecha || h.titulo);
      return hitos.length > 1 ? parts(hitos, 6, (p) => ({ hitos: p })) : fallback();
    }
    case "proceso": {
      const pasos = list(get(raw, "pasos", "etapas", "items")).map((p) => { const [t, d] = pair(p, ["titulo", "texto", "nombre"], ["detalle", "descripcion"]); return { titulo: t, detalle: d }; }).filter((p) => p.titulo);
      return pasos.length > 1 ? parts(pasos, 5, (p) => ({ pasos: p })) : fallback();
    }
    case "cita": { const texto = str(get(raw, "texto", "cita"), 420).replace(/^[«"“]+|[»"”]+$/g, ""); return texto ? [{ ...base, tipo, texto, autor: str(get(raw, "autor", "fuente"), 120) }] : fallback(); }
    case "imagen": return [{ ...base, tipo, imagen: str(get(raw, "imagen", "archivo"), 200), texto: str(raw.texto, 500), puntos: points(raw.puntos).slice(0, 5) }];
    case "pregunta": {
      const pregunta = str(raw.pregunta, 220), opciones = list(get(raw, "opciones", "respuestas")).map((o) => str(isObject(o) ? get(o, "texto", "opcion") : o, 160).replace(/^[A-Da-d][).:]\s*/, "")).filter(Boolean).slice(0, 5);
      if (opciones.length < 2) return fallback();
      const c = get(raw, "correcta", "respuesta", "respuesta_correcta"), text = str(c);
      const byText = opciones.findIndex((o) => plain(o) === plain(text)), flagged = list(get(raw, "opciones", "respuestas")).findIndex((o) => isObject(o) && o.correcta === true);
      const index = flagged >= 0 ? flagged : byText >= 0 ? byText : /^[a-e]\b/i.test(text) ? text.toLowerCase().charCodeAt(0) - 97 : Number.parseInt(text, 10) - 1;
      return [{ ...base, titulo: pregunta || titulo, tipo, opciones, correcta: opciones[index] === undefined ? -1 : index, explicacion: str(raw.explicacion, 320) }];
    }
    case "tarjetas": {
      const tarjetas = list(get(raw, "tarjetas", "items")).map((t) => { const [f, r] = pair(t, ["frente", "titulo", "termino", "pregunta"], ["reverso", "detalle", "texto", "respuesta"]); return { frente: f, reverso: r }; }).filter((t) => t.frente);
      return tarjetas.length ? parts(tarjetas, 6, (p) => ({ tarjetas: p })) : fallback();
    }
    case "pestanas": { const pestanas = list(get(raw, "pestanas", "secciones", "items")).map(group).filter((g) => g.titulo && (g.texto || g.puntos.length)).slice(0, 5); return pestanas.length > 1 ? [{ ...base, tipo, pestanas }] : fallback(); }
    default: return fallback();
  }
}

/** Objetos completos de una lista, aunque el resto del JSON esté dañado o cortado. */
function objects(text: string): unknown[] {
  const out: unknown[] = [];
  let depth = 0, start = -1, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    // Una comilla sin cerrar solo puede dañar su línea: cada diapositiva va en la suya.
    if (c === '"') quoted = true;
    else if (c === "{") { if (depth++ === 0) start = i; }
    else if (c === "}" && depth && --depth === 0) { const v = parse(text.slice(start, i + 1)); if (v !== undefined) out.push(v); }
  }
  return out;
}
function parse(text: string): unknown {
  // Comas sobrantes y saltos de línea dentro de los textos son los errores más comunes.
  for (const t of [text, text.replace(/,\s*([}\]])/g, "$1"), text.replace(/[\r\n\t]+/g, " ").replace(/,\s*([}\]])/g, "$1")]) try { return JSON.parse(t); } catch { /* siguiente intento */ }
}
export function parseDeck(text: string): Deck | undefined {
  let raw = parse(text);
  if (raw === undefined) {
    const at = text.search(/"(diapositivas|slides)"\s*:\s*\[/), body = at < 0 ? text : text.slice(text.indexOf("[", at) + 1);
    let slides = objects(body);
    if (!slides.length) slides = body.split("\n").flatMap(objects);
    else { const lines = body.split("\n").flatMap(objects); if (lines.length > slides.length) slides = lines; }
    raw = { titulo: /"titulo"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1], diapositivas: slides };
  }
  const slides = Array.isArray(raw) ? raw : isObject(raw) ? list(get(raw, "diapositivas", "slides")) : [];
  const diapositivas = slides.slice(0, 80).flatMap(normalize);
  if (!diapositivas.length) return;
  const cover = diapositivas.find((s) => s.tipo === "portada"), titulo = str(isObject(raw) ? get(raw, "titulo", "title") : "", 140) || cover?.titulo || diapositivas[0]!.titulo || "Presentación";
  if (!cover) diapositivas.unshift({ tipo: "portada", titulo, subtitulo: "", notas: "" });
  return { titulo, diapositivas };
}
export const imageNames = (d: Deck) => [...new Set(d.diapositivas.flatMap((s) => (s.tipo === "imagen" && s.imagen ? [s.imagen] : [])))];
/** Imágenes disponibles para la presentación, por nombre en minúsculas. */
export type Images = Map<string, { bytes: Buffer; format: "jpeg" | "png"; width: number; height: number }>;
