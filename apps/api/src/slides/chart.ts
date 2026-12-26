import type { SlideOf } from "./schema.ts";

/** Colores de los gráficos: derivados de los institucionales y validados para daltonismo y contraste. El orden es fijo. */
export const SERIES = ["#21529B", "#C98A00", "#C03928", "#2E8FCB", "#E0605F"];
type Chart = SlideOf<"grafico">;
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const nf = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1, notation: "compact" });
export const value = (v: number | null, unit: string, short = false) => {
  if (v === null) return "Sin dato";
  const n = (short && Math.abs(v) >= 100_000 ? compact : nf).format(v);
  return unit === "%" ? `${n} %` : /^(\$|US\$|USD|COP|€)$/.test(unit) ? `${unit} ${n}` : unit ? `${n} ${unit}` : n;
};
/** Una unidad larga («horas semanales») no cabe junto a cada cifra: se escribe una sola vez, al lado del gráfico. */
export const longUnit = (unit: string) => unit.length > 3;
/** Escala redonda que incluye el cero en barras. */
export function scale(values: number[], zero: boolean) {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (zero || lo > 0 && lo < hi * 0.6) lo = Math.min(0, lo);
  if (zero) hi = Math.max(0, hi);
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const from = Math.floor(lo / step) * step, ticks: number[] = [];
  for (let t = from; ; t += step) { ticks.push(Number(t.toPrecision(12))); if (t >= hi - step * 1e-6) break; }
  return { ticks, lo: ticks[0]!, hi: ticks.at(-1)! };
}
const W = 1300, H = 700;
/** Corta en hasta dos líneas para que las etiquetas del eje no se pisen. */
function wrap(s: string, chars: number) {
  const lines = [""];
  for (const w of s.split(" ")) { const l = lines.at(-1)!; if (l && l.length + w.length + 1 > chars) lines.push(w); else lines[lines.length - 1] = l ? `${l} ${w}` : w; }
  const out = lines.slice(0, 2).map((l) => (l.length > chars + 2 ? `${l.slice(0, chars)}…` : l));
  if (lines.length > 2 && !out[1]!.endsWith("…")) out[1] += "…";
  return out;
}
const label = (x: number, y: number, lines: string[], anchor: string, cls = "ax") => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? 28 : 0}">${esc(l)}</tspan>`).join("")}</text>`;
const tip = (title: string, rows: [string, string, string][]) => `data-tip="${esc(JSON.stringify({ t: title, r: rows }))}"`;
/** Barra anclada a la base, con el extremo del dato redondeado. */
function bar(x: number, y: number, w: number, h: number, side: "up" | "down" | "right" | "left") {
  const r = Math.min(6, w / 2, h / 2), n = (v: number) => v.toFixed(1);
  if (side === "up") return `M${n(x)} ${n(y + h)}V${n(y + r)}q0-${r} ${r}-${r}H${n(x + w - r)}q${r} 0 ${r} ${r}V${n(y + h)}z`;
  if (side === "down") return `M${n(x)} ${n(y)}V${n(y + h - r)}q0 ${r} ${r} ${r}H${n(x + w - r)}q${r} 0 ${r}-${r}V${n(y)}z`;
  if (side === "right") return `M${n(x)} ${n(y)}H${n(x + w - r)}q${r} 0 ${r} ${r}V${n(y + h - r)}q0 ${r}-${r} ${r}H${n(x)}z`;
  return `M${n(x + w)} ${n(y)}H${n(x + r)}q-${r} 0-${r} ${r}V${n(y + h - r)}q0 ${r} ${r} ${r}H${n(x + w)}z`;
}
export function chartSvg(c: Chart): string {
  const { categorias: cats, series } = c, unit = longUnit(c.unidad) ? "" : c.unidad, all = series.flatMap((s) => s.valores).filter((v) => v !== null);
  const rows = (i: number): [string, string, string][] => series.map((s, k) => [SERIES[k]!, s.nombre, value(s.valores[i]!, unit)]);
  const open = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${c.titulo}. ${c.mensaje}`)}" class="chart">`;
  let out = "";
  if (c.grafico === "dona") {
    const values = series[0]!.valores.map((v) => v ?? 0), total = values.reduce((a, b) => a + b, 0) || 1, cx = 340, cy = H / 2, R = 290, r = 185;
    let a = -Math.PI / 2;
    const p = (ang: number, rad: number) => `${(cx + Math.cos(ang) * rad).toFixed(1)} ${(cy + Math.sin(ang) * rad).toFixed(1)}`;
    values.forEach((v, i) => {
      const end = a + (v / total) * Math.PI * 2 * 0.99999, big = end - a > Math.PI ? 1 : 0;
      if (v > 0) out += `<path class="mark" tabindex="0" style="--i:${i}" fill="${SERIES[i]}" stroke="#fff" stroke-width="4" d="M${p(a, R)}A${R} ${R} 0 ${big} 1 ${p(end, R)}L${p(end, r)}A${r} ${r} 0 ${big} 0 ${p(a, r)}z" ${tip(cats[i]!, [[SERIES[i]!, `${nf.format(Math.round((v / total) * 1000) / 10)} %`, value(v, unit)]])}/>`;
      a = end;
    });
    out += `<text x="${cx}" y="${cy + 8}" text-anchor="middle" class="big">${esc(value(unit === "%" ? null : total, unit, true)).replace("Sin dato", "")}</text>${unit === "%" ? "" : `<text x="${cx}" y="${cy + 48}" text-anchor="middle" class="ax">Total</text>`}`;
    const step = Math.min(110, 560 / values.length), top = cy - (step * (values.length - 1)) / 2;
    values.forEach((v, i) => { const y = top + i * step; out += `<rect x="730" y="${y - 20}" width="26" height="26" rx="5" fill="${SERIES[i]}"/>${label(774, y + 2, [cats[i]!.length > 34 ? `${cats[i]!.slice(0, 33)}…` : cats[i]!], "start", "lg")}<text x="${W - 10}" y="${y + 2}" text-anchor="end" class="val">${esc(value(v, unit))}${unit === "%" ? "" : ` · ${nf.format(Math.round((v / total) * 100))} %`}</text>`; });
    return `${open}${out}</svg>`;
  }
  const horizontal = c.grafico === "barras_horizontales", lines = c.grafico === "lineas", { ticks, lo, hi } = scale(all, !lines);
  const direct = !lines && all.length <= 12;
  if (horizontal) {
    const chars = 24, left = Math.min(360, 30 + Math.max(...cats.map((s) => Math.min(chars, s.length))) * 14), right = W - (direct ? 130 : 30), top = 10, bottom = H - 50, X = (v: number) => left + ((v - lo) / (hi - lo)) * (right - left);
    for (const t of ticks) if (!direct || t === 0) out += `<line x1="${X(t)}" x2="${X(t)}" y1="${top}" y2="${bottom}" class="${t === 0 ? "base" : "grid"}"/>${direct ? "" : label(X(t), bottom + 36, [value(t, unit, true)], "middle")}`;
    const band = (bottom - top) / cats.length, size = Math.min(56, (band * 0.72) / series.length);
    cats.forEach((cat, i) => {
      const y0 = top + band * i + (band - size * series.length) / 2, ls = wrap(cat, chars);
      out += label(left - 16, top + band * i + band / 2 + 8 - (ls.length - 1) * 14, ls, "end");
      series.forEach((s, k) => { const v = s.valores[i]!; if (v === null) return; const w = Math.max(1, Math.abs(X(v) - X(0))); out += `<path class="mark grow-x" tabindex="0" style="--i:${i}" fill="${SERIES[k]}" d="${bar(Math.min(X(0), X(v)), y0 + size * k + 1, w, size - 2, v < 0 ? "left" : "right")}" ${tip(cat, rows(i))}/>${direct ? `<text x="${Math.max(X(v), X(0)) + 12}" y="${y0 + size * k + size / 2 + 8}" class="val">${esc(value(v, unit, true))}</text>` : ""}`; });
    });
    return `${open}${out}</svg>`;
  }
  const left = 20 + Math.max(...ticks.map((t) => value(t, unit, true).length)) * 13, right = W - 20, top = 40, bottom = H - 80, Y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  for (const t of ticks) out += `<line x1="${left}" x2="${right}" y1="${Y(t)}" y2="${Y(t)}" class="${t === 0 || t === lo ? "base" : "grid"}"/>${label(left - 14, Y(t) + 8, [value(t, unit, true)], "end")}`;
  const band = (right - left) / cats.length, center = (i: number) => left + band * (i + 0.5), every = Math.ceil(cats.length / 12);
  cats.forEach((cat, i) => { if (i % every === 0) out += label(center(i), bottom + 36, wrap(cat, Math.max(6, Math.floor((band * every) / 13))), "middle"); });
  if (lines) {
    series.forEach((s, k) => {
      let d = "", pen = false;
      s.valores.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${center(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; });
      out += `<path class="line" pathLength="1" d="${d}" fill="none" stroke="${SERIES[k]}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
      s.valores.forEach((v, i) => { if (v !== null) out += `<circle cx="${center(i)}" cy="${Y(v)}" r="8" fill="${SERIES[k]}" stroke="#fff" stroke-width="3"/>${(series.length === 1 && cats.length <= 8) || (i === cats.length - 1 && series.length < 3 && cats.length <= 12) ? `<text x="${center(i)}" y="${Y(v) - 20}" text-anchor="middle" class="val">${esc(value(v, unit, true))}</text>` : ""}`; });
    });
    cats.forEach((cat, i) => { out += `<g class="hit" tabindex="0" ${tip(cat, rows(i))}><rect x="${left + band * i}" y="${top}" width="${band}" height="${bottom - top}" fill="transparent"/><line x1="${center(i)}" x2="${center(i)}" y1="${top}" y2="${bottom}" class="cross"/></g>`; });
  } else {
    const size = Math.min(110, (band * 0.74) / series.length);
    cats.forEach((cat, i) => {
      const x0 = center(i) - (size * series.length) / 2;
      series.forEach((s, k) => { const v = s.valores[i]!; if (v === null) return; const h = Math.max(1, Math.abs(Y(v) - Y(0))); out += `<path class="mark grow-y" tabindex="0" style="--i:${i}" fill="${SERIES[k]}" d="${bar(x0 + size * k + 1, Math.min(Y(0), Y(v)), size - 2, h, v < 0 ? "down" : "up")}" ${tip(cat, rows(i))}/>${direct ? `<text x="${x0 + size * (k + 0.5)}" y="${v < 0 ? Y(v) + 32 : Y(v) - 12}" text-anchor="middle" class="val">${esc(value(v, unit, true))}</text>` : ""}`; });
    });
  }
  return `${open}${out}</svg>`;
}
