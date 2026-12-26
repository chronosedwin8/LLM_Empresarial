import type { Brand } from "./brand.ts";
import { plain, toBlocks, type Block, type Run } from "./export/blocks.ts";
import { toQueries } from "./gateway/types.ts";
import type { ChartKind, SlideOf } from "./slides/schema.ts";
import type { Stats } from "./stats.ts";

/*
 * Reporte de uso. Las cifras, tablas y gráficos salen siempre de la base de datos; un modelo solo redacta el análisis,
 * a partir de totales por departamento y sin nombres de personas.
 */
export interface ReportOptions { stats: Stats; from: string; to: string; org: string; scope: string; author: string; /** Importes: solo para el administrador. */ money: boolean; brand: Brand; analysis?: { text: string; model: string } }

const int = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 0 });
const dec = (n: number, d = 1) => n.toLocaleString("es-CO", { maximumFractionDigits: d });
const usd = (nano: number) => `USD ${(nano / 1e9).toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (a: number, b: number) => (!b ? "" : a > 0 && a / b < 0.005 ? "<1 %" : `${dec((a / b) * 100, 0)} %`);
const date = (d: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-CO", { ...o, timeZone: "UTC" });
export const change = (now: number, before: number) => { if (!before) return now ? "Sin uso previo" : "Sin cambio"; if (before < 10 && now !== before) return `${now > before ? "+" : "−"}${dec(Math.abs(now - before))}`; const p = Math.round((now / before - 1) * 100); return p ? `${p > 0 ? "+" : "−"}${int(Math.abs(p))} %` : "Sin cambio"; };
const DAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

const bold = (text: string): Run[] => [{ text, bold: true }];
const h = (level: 1 | 2 | 3, text: string): Block => ({ type: "heading", level, runs: [{ text }] });
const p = (text: string): Block => ({ type: "paragraph", runs: [{ text }] });
let lists = 5000;
const items = (texts: string[]): Block[] => { const list = ++lists; return texts.map((t, n) => ({ type: "item", level: 0, ordered: false, list, n: n + 1, runs: t.split(/(\*\*.+?\*\*)/).filter(Boolean).map((x) => (x.startsWith("**") ? { text: x.slice(2, -2), bold: true } : { text: x })) })); };
const table = (title: string, head: string[], rows: string[][], left = 1): Block => ({ type: "table", title, head: head.map((t) => [{ text: t }]), rows: rows.map((r) => r.map((c, i) => (i === 0 ? bold(c) : [{ text: c }]))), align: head.map((_, i) => (i < left ? "left" : "right")) });
const chart = (grafico: ChartKind, titulo: string, categorias: string[], series: SlideOf<"grafico">["series"], unidad = ""): Block => ({ type: "chart", chart: { tipo: "grafico", titulo, notas: "", grafico, categorias, series, unidad, mensaje: "" } });

export interface DepartmentRow { id: string | null; label: string; members: number; people: number; requests: number; queries: number; cost_nano: number; before: number; perMember: number; low: string }
/** Poco uso: nadie entró, participa menos de la mitad, o cada persona usa menos de un tercio del promedio. */
export function departmentRows(s: Stats): DepartmentRow[] {
  const used = new Map(s.byDepartment.map((d) => [d.id, d])), before = new Map(s.byDepartmentBefore.map((d) => [d.id, d.requests as number]));
  const all = [...s.departments, ...s.byDepartment.filter((d) => !s.departments.some((x) => x.id === d.id)).map((d) => ({ id: d.id, label: d.label, members: d.members ?? 0 }))];
  const rows = all.map((d) => { const u = used.get(d.id), requests = u?.requests ?? 0; return { id: d.id, label: d.label, members: d.members, people: u?.people ?? 0, requests, cost_nano: u?.cost_nano ?? 0, queries: toQueries(u?.cost_nano ?? 0, s.query_nano), before: before.get(d.id) ?? 0, perMember: d.members ? requests / d.members : 0, low: "" }; });
  const counted = rows.filter((r) => r.members), average = counted.reduce((n, r) => n + r.requests, 0) / (counted.reduce((n, r) => n + r.members, 0) || 1);
  for (const r of counted) r.low = !r.requests ? "Sin uso en el periodo" : r.people < r.members / 2 ? `Participan ${r.people} de ${r.members} personas` : r.perMember < average / 3 ? `${dec(r.perMember)} respuestas por persona; el promedio es ${dec(average)}` : "";
  return rows.sort((a, b) => b.requests - a.requests || b.cost_nano - a.cost_nano || a.label.localeCompare(b.label, "es"));
}

/** Lo único que recibe el modelo: totales, sin nombres ni correos de personas. */
export function digest(o: Omit<ReportOptions, "analysis" | "brand">) {
  const { stats: s } = o, t = s.total, b = s.previous, rows = departmentRows(s), peak = s.byHour.reduce((a: any, x: any) => (x.requests > a.requests ? x : a)), day = s.byWeekday.reduce((a: any, x: any) => (x.requests > a.requests ? x : a));
  return [
    `Periodo: ${date(o.from)} a ${date(o.to)} (${s.days} días). Alcance: ${o.scope}.`,
    `Respuestas: ${int(t.requests)} (periodo anterior: ${int(b.requests)}; cambio: ${change(t.requests, b.requests)}).`,
    `Personas activas: ${t.people} de ${s.members} (${pct(t.people, s.members)}); en el periodo anterior: ${b.people}. Personas sin uso: ${s.idle.length}.`,
    `Consultas de referencia: ${dec(toQueries(t.cost_nano, s.query_nano))}.${o.money ? ` Costo: ${usd(t.cost_nano)} (anterior: ${usd(b.cost_nano)}).` : ""} Respuestas fallidas: ${t.failed}.`,
    t.requests ? `Mayor actividad: ${DAYS[day.weekday - 1]} y la franja de ${peak.hour}:00 a ${peak.hour}:59.` : "",
    "Modelos:", ...s.byModel.map((m: any) => `- ${m.label}: ${int(m.requests)} respuestas (${pct(m.requests, t.requests)}), ${m.people} personas${o.money ? `, ${usd(m.cost_nano)}` : ""}.`),
    "Departamentos:", ...rows.map((r) => `- ${r.label}: ${int(r.requests)} respuestas (${pct(r.requests, t.requests) || "0 %"}), ${r.people} de ${r.members} personas, ${dec(r.perMember)} por persona, cambio ${change(r.requests, r.before)}${r.low ? `. POCO USO: ${r.low}` : ""}.`),
  ].filter(Boolean).join("\n");
}
export const REPORT_PROMPT = `Eres analista de adopción de tecnología. Redactas la parte escrita de un reporte de uso de una plataforma de inteligencia artificial para la dirección de una institución. Recibes los datos ya calculados.
Escribe en español, en Markdown, solo estas secciones y con estos títulos:
## Resumen ejecutivo
Un párrafo de 3 a 5 frases con lo más importante para decidir.
## Hallazgos
De 3 a 6 viñetas. Cada una dice qué pasó y por qué importa. Incluye los departamentos que más usaron la plataforma y los de poco uso.
## Recomendaciones
De 3 a 5 viñetas con acciones concretas, realizables el próximo mes, y a qué departamento van dirigidas.
Reglas: usa solo las cifras recibidas, tal como están escritas; no calcules cifras nuevas, no inventes causas ni nombres. Si algo es una posibilidad, dilo como posibilidad. Sin tablas, sin introducción y sin despedida. Tono sobrio.`;

const numbers = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/[.,]$/, ""));
/** Retira del análisis cada frase con una cifra que no estaba en los datos. Los números pequeños se permiten: «tres acciones», «2 semanas». */
export function checkAnalysis(text: string, source: string): string | undefined {
  const known = new Set(numbers(source)), wrong = (s: string) => numbers(s).some((n) => !known.has(n) && !(/^\d+$/.test(n) && Number(n) <= 12));
  const out = text.replace(/```\w*/g, "").split("\n").map((line) => {
    if (/^\s*(#|$)/.test(line)) return line;
    const mark = /^\s*(?:[-*•]|\d+\.)\s+/.exec(line)?.[0] ?? "", rest = line.slice(mark.length).split(/(?<=[.!?])\s+(?=[\p{Lu}¿¡*])/u).filter((s) => !wrong(s)).join(" ");
    return rest ? (mark ? `- ${rest}` : rest) : "";
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const sections = out.split(/^## /m).slice(1);
  return sections.length >= 3 && sections.every((s) => s.split("\n").slice(1).join("").trim().length > 30) ? `## ${sections.join("## ")}` : undefined;
}
/** Texto sin modelo: describe las mismas cifras con reglas fijas. */
function plainAnalysis(o: ReportOptions, rows: DepartmentRow[]): Block[] {
  const { stats: s } = o, t = s.total, top = rows.filter((r) => r.requests && r.id).slice(0, 3), low = rows.filter((r) => r.low), model = s.byModel.toSorted((a: any, b: any) => b.requests - a.requests)[0];
  if (!t.requests) return [h(2, "Resumen ejecutivo"), p("No hubo respuestas de los modelos en este periodo.")];
  return [h(2, "Resumen ejecutivo"),
    p(`Entre el ${date(o.from)} y el ${date(o.to)}, ${int(t.people)} de ${int(s.members)} personas (${pct(t.people, s.members)}) usaron la plataforma y recibieron ${int(t.requests)} respuestas. ${s.previous.requests ? `Frente al periodo anterior, el cambio fue de ${change(t.requests, s.previous.requests)}.` : "No hay uso en el periodo anterior para comparar."}`),
    ...items([
      ...(top.length && s.departments.length !== 1 ? [`**Mayor uso:** ${top.map((r) => `${r.label} (${int(r.requests)})`).join(", ")}.`] : []),
      ...(model ? [`**Modelo más usado:** ${model.label}, con ${pct(model.requests, t.requests)} de las respuestas.`] : []),
      ...(low.length ? [`**Poco uso:** ${low.map((r) => r.label).join(", ")}. Conviene revisar con cada equipo si falta acceso, capacitación o un caso de uso claro.`] : []),
      ...(s.idle.length ? [`**Personas sin uso:** ${int(s.idle.length)}. Al final están agrupadas por departamento.`] : []),
    ])];
}

export function reportBlocks(o: ReportOptions): Block[] {
  const { stats: s, money } = o, t = s.total, b = s.previous, q = (nano: number) => dec(toQueries(nano, s.query_nano)), rows = departmentRows(s), one = s.departments.length === 1;
  const out: Block[] = [h(1, `Reporte de uso de AI Workspace`), { type: "paragraph", runs: [{ text: "Alcance: ", bold: true }, { text: `${o.scope}\n` }, { text: "Periodo: ", bold: true }, { text: `${date(o.from)} a ${date(o.to)} (${s.days} ${s.days === 1 ? "día" : "días"})\n` }, { text: "Elaborado por: ", bold: true }, { text: `${o.author}, ${date(new Date(Date.now() - 5 * 3600_000).toISOString())}` }] }];
  if (s.simulated) out.push({ type: "paragraph", quote: true, runs: [{ text: "Datos de una organización en modo simulado: no hubo cargos de los proveedores." }] });
  out.push(...(o.analysis ? toBlocks(o.analysis.text) : plainAnalysis(o, rows)));

  out.push(h(2, "Indicadores principales"), table("Indicadores", ["Indicador", "Este periodo", "Periodo anterior", "Cambio"], [
    ["Respuestas", int(t.requests), int(b.requests), change(t.requests, b.requests)], ["Consultas de referencia", q(t.cost_nano), q(b.cost_nano), change(t.cost_nano, b.cost_nano)],
    ...(money ? [["Costo", usd(t.cost_nano), usd(b.cost_nano), change(t.cost_nano, b.cost_nano)]] : []),
    ["Personas activas", `${int(t.people)} de ${int(s.members)}`, int(b.people), change(t.people, b.people)], ["Respuestas por persona activa", t.people ? dec(t.requests / t.people) : "0", b.people ? dec(b.requests / b.people) : "0", change(t.people ? t.requests / t.people : 0, b.people ? b.requests / b.people : 0)],
    ["Tiempo habitual de respuesta", t.duration_ms == null ? "" : `${dec(t.duration_ms / 1000)} s`, b.duration_ms == null ? "" : `${dec(b.duration_ms / 1000)} s`, ""], ["Respuestas fallidas", int(t.failed), int(b.failed), change(t.failed, b.failed)],
  ]));
  if (!t.requests) return [...out, ...idle(s)];

  const step = s.days > 180 ? 30 : s.days > 31 ? 7 : 1, points: { label: string; value: number }[] = [];
  for (let i = 0; i < s.byDay.length; i += step) { const part = s.byDay.slice(i, i + step); points.push({ label: date(part[0].day, { day: "numeric", month: "short" }), value: part.reduce((n: number, r: any) => n + r.requests, 0) }); }
  if (points.length > 1) out.push(h(2, `Evolución: respuestas por ${step === 1 ? "día" : step === 7 ? "semana" : "periodo de 30 días"}`), chart("lineas", "Evolución de las respuestas", points.map((x) => x.label), [{ nombre: "Respuestas", valores: points.map((x) => x.value) }]));

  const models = s.byModel.toSorted((x: any, y: any) => y.requests - x.requests || y.cost_nano - x.cost_nano);
  out.push(h(2, "Uso por modelo"), ...(models.length > 1 ? [chart("barras_horizontales", "Respuestas por modelo", models.slice(0, 8).map((m: any) => m.label), [{ nombre: "Respuestas", valores: models.slice(0, 8).map((m: any) => m.requests) }])] : []),
    table("Modelos", ["Modelo", "Respuestas", "% del total", "Personas", "Tiempo habitual", "Consultas", ...(money ? ["Costo"] : [])], models.map((m: any) => [m.label, int(m.requests), pct(m.requests, t.requests), int(m.people), m.duration_ms == null ? "" : `${dec(m.duration_ms / 1000)} s`, q(m.cost_nano), ...(money ? [usd(m.cost_nano)] : [])])));

  if (!one) {
    const shown = rows.filter((r) => r.members || r.requests).slice(0, 12);
    out.push(h(2, "Uso por departamento"), ...(shown.length > 1 ? [chart("barras_horizontales", "Respuestas por departamento", shown.map((r) => r.label), [{ nombre: "Respuestas", valores: shown.map((r) => r.requests) }])] : []),
      table("Departamentos", ["Departamento", "Personas activas", "Participación", "Respuestas", "Por persona", "Consultas", ...(money ? ["Costo"] : []), "Cambio"], rows.map((r) => [r.label, r.members ? `${r.people} de ${r.members}` : int(r.people), r.members ? pct(Math.min(r.people, r.members), r.members) : "", int(r.requests), r.members ? dec(r.perMember) : "", dec(r.queries), ...(money ? [usd(r.cost_nano)] : []), change(r.requests, r.before)])));
    const low = rows.filter((r) => r.low);
    out.push(h(3, "Departamentos con poco uso"), low.length ? table("Poco uso", ["Departamento", "Motivo"], low.map((r) => [r.label, r.low]), 2) : p("Ningún departamento está por debajo de los criterios de poco uso."),
      p("Se señala un departamento cuando nadie lo usó, participó menos de la mitad de sus personas, o cada persona recibió menos de un tercio de las respuestas del promedio."));
  }

  out.push(h(2, "Ranking de personas por departamento"));
  if (!one) { const best = s.byUser.filter((u: any) => u.requests).toSorted((x: any, y: any) => y.requests - x.requests).slice(0, 10); if (best.length > 1) out.push(h(3, "Diez primeras posiciones"), chart("barras_horizontales", "Personas con más respuestas", best.map((u: any) => u.label), [{ nombre: "Respuestas", valores: best.map((u: any) => u.requests) }])); }
  for (const d of rows.filter((r) => r.requests)) {
    const people = s.byDepartmentUser.filter((u: any) => u.department_id === d.id && u.requests).toSorted((x: any, y: any) => y.requests - x.requests || x.label.localeCompare(y.label, "es")), top = s.byDepartmentModel.find((m: any) => m.department_id === d.id && m.requests);
    out.push(h(3, d.label), table(d.label, ["Persona", "Puesto", "Respuestas", "% del depto.", "Días activos", "Último uso", "Consultas", ...(money ? ["Costo"] : [])], people.map((u: any, i: number) => [u.label, String(i + 1), int(u.requests), pct(u.requests, d.requests), int(u.active_days), u.last_at ? date(new Date(new Date(u.last_at).getTime() - 5 * 3600_000).toISOString(), { day: "numeric", month: "short" }) : "", q(u.cost_nano), ...(money ? [usd(u.cost_nano)] : [])])));
    if (top) out.push(p(`Modelo más usado: ${top.label}, con ${pct(top.requests, d.requests)} de las respuestas del departamento.`));
  }

  const hours = s.byHour.filter((x: any) => x.hour >= 5 && x.hour <= 21), week = s.byWeekday;
  out.push(h(2, "Cuándo se usa"), chart("barras", "Respuestas por día de la semana", DAYS, [{ nombre: "Respuestas", valores: week.map((x: any) => x.requests) }]), h(3, "Por hora del día"), chart("barras", "Respuestas por hora", hours.map((x: any) => `${x.hour}h`), [{ nombre: "Respuestas", valores: hours.map((x: any) => x.requests) }]));
  if (money) {
    const m = s.month, projected = m.elapsed_days >= 1 ? (m.cost_nano / m.elapsed_days) * m.month_days : null;
    out.push(h(2, "Presupuesto del mes en curso"), table("Presupuesto", ["Concepto", "Valor"], [["Gasto acumulado", usd(m.cost_nano)], ["Tope mensual", m.limit_nano === null ? "Sin tope" : usd(m.limit_nano)], ...(m.limit_nano ? [["Tope usado", pct(m.cost_nano, m.limit_nano)]] : []), ...(projected === null ? [] : [["Proyección al cierre, al ritmo actual", usd(projected)]])]));
  }
  out.push(...idle(s), h(2, "Cómo leer este reporte"), ...items([
    "Una consulta de referencia equivale a leer cerca de nueve páginas y recibir una de respuesta. Las preguntas cortas consumen menos; los documentos extensos, más.",
    "El uso de cada persona se cuenta en su departamento principal. El reporte no incluye el contenido de las conversaciones.",
    "La cantidad de respuestas mide el uso, no la calidad del trabajo ni el desempeño de una persona.",
    ...(o.analysis ? [`El resumen, los hallazgos y las recomendaciones fueron redactados con ${o.analysis.model} a partir de totales, sin nombres de personas. Las tablas y los gráficos provienen directamente de los registros.`] : []),
  ]));
  return out;
}
function idle(s: Stats): Block[] {
  if (!s.idle.length) return [];
  const groups = Map.groupBy(s.idle as any[], (u) => (u.departments as string | null) ?? "Sin departamento");
  return [h(2, "Personas sin uso en el periodo"), table("Sin uso", ["Departamento", "Personas"], [...groups].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([d, l]) => [d, l.map((u) => u.label).join(", ")]), 2)];
}
/** Texto para buscarlo en la biblioteca o adjuntarlo a un chat. */
export const blocksText = (blocks: Block[]) => blocks.map((b) => (b.type === "heading" ? `${"#".repeat(b.level)} ${plain(b.runs)}` : b.type === "table" ? [b.head, ...b.rows].map((r) => `| ${r.map(plain).join(" | ")} |`).join("\n") : b.type === "item" ? `- ${plain(b.runs)}` : "runs" in b ? plain(b.runs) : "")).filter(Boolean).join("\n\n");
