import { readFileSync } from "node:fs";
import type { Brand } from "../brand.ts";
import { webFont } from "../brand.ts";
import { chartSvg, esc, SERIES, value, longUnit } from "./chart.ts";
import type { Deck, Group, Images, Point, Slide, SlideOf } from "./schema.ts";

const asset = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const CSS = asset("deck.css"), JS = asset("deck.js");
const uri = (b: Buffer, type: string) => `data:${type};base64,${b.toString("base64")}`;

const bullets = (items: Point[], cls = "", steps = false) => `<ul class="points ${cls}">${items.map((p) => `<li${steps ? " data-step" : ""}>${esc(p.texto)}${p.detalle ? `<span class="detail">${esc(p.detalle)}</span>` : ""}</li>`).join("")}</ul>`;
const groupBody = (g: Group) => `${g.texto ? `<p>${esc(g.texto)}</p>` : ""}${g.puntos.length ? bullets(g.puntos, "small") : ""}`;
/** Columnas en las que casi todo son cantidades: se alinean a la derecha. */
export const numeric = (rows: string[][], i: number) => { const filled = rows.map((r) => r[i]!).filter(Boolean); return filled.length > 0 && filled.filter((c) => /^[^\p{L}]*\d[\d.,\s]*(%|M|K|mil|millones)?$/u.test(c) && !/\d[/-]\d/.test(c)).length >= filled.length * 0.8; };
export function table(head: string[], rows: string[][]) {
  const cls = head.map((_, i) => (numeric(rows, i) ? ' class="n"' : ""));
  return `<table>${head.some(Boolean) ? `<thead><tr>${head.map((h, i) => `<th${cls[i]}>${esc(h)}</th>`).join("")}</tr></thead>` : ""}<tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${cls[i]}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}
export const chartRows = (s: SlideOf<"grafico">) => ({ head: ["", ...s.series.map((x) => x.nombre || "Valor")], rows: s.categorias.map((c, i) => [c, ...s.series.map((x) => value(x.valores[i]!, s.unidad))]) });
/** En la plantilla el cierre ya dice «Danke!»: no se repite. */
export const thanks = (t: string, custom: boolean) => custom && /^[¡!\s]*(muchas\s+)?(gracias|danke|vielen dank)[\s!.]*$/i.test(t);
const ICONS: [string, string, string][] = [
  ["prev", "Anterior (←)", "M15 5l-7 7 7 7"], ["next", "Siguiente (→)", "M9 5l7 7-7 7"], ["index", "Índice (I)", "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"], ["over", "Vista general (O)", "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
  ["laser", "Puntero (L)", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 3v3M12 18v3M3 12h3M18 12h3"], ["present", "Vista del orador (N)", "M4 5h16v10H4zM12 15v4M8 19h8"], ["print", "Imprimir o guardar en PDF (P)", "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z"], ["full", "Pantalla completa (F)", "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"], ["help", "Ayuda (H)", "M9 9a3 3 0 1 1 4 2.8c-.8.4-1 1-1 1.7M12 17h.01"],
];
const HELP: [string, string][] = [["→, espacio, clic", "Avanzar"], ["←", "Retroceder"], ["Número y Enter", "Ir a una diapositiva"], ["I", "Índice"], ["O", "Vista general"], ["F", "Pantalla completa"], ["N", "Vista del orador, con notas y cronómetro"], ["L", "Puntero"], ["B", "Pantalla en negro"], ["A", "Mostrar todo sin pasos"], ["P", "Imprimir o guardar en PDF"], ["Esc", "Cerrar"]];

export function toHtml(deck: Deck, brand: Brand, images: Images): string {
  const { colors, deck: tones, art } = brand.info, custom = brand.custom;
  let sections = 0;
  /** Las figuras que se usan, una sola vez cada una. */
  const used = new Map<string, string>();
  const drawing = (n: number) => { if (!art.length) return ""; const id = art[n % art.length]!; const src = brand.dataUri(`linea/${id}.png`); if (!src) return ""; used.set(id, src); return `<img class="drawing" alt="" data-art="${id}">`; };
  const seal = custom ? '<div class="seal"><img alt="" data-art="logo"></div>' : "";
  const interior = (s: Slide, body: string) => `<div class="slide int"><h2 class="fit">${esc(s.titulo)}</h2>${body}</div>`;
  const draw = (s: Slide): string => {
    switch (s.tipo) {
      case "portada": return `<div class="slide color cover" style="--bg:${tones.portada}"><div class="hero fit"><h1>${esc(s.titulo)}</h1>${s.subtitulo ? `<p>${esc(s.subtitulo)}</p>` : ""}</div></div>`;
      case "seccion": { const n = sections++; return `<div class="slide color" style="--bg:${n % 2 ? tones.portada : tones.cierre}">${drawing(n * 4 + 5)}<div class="hero fit"><h1>${esc(s.titulo)}</h1>${s.subtitulo ? `<p>${esc(s.subtitulo)}</p>` : ""}</div>${seal}</div>`; }
      case "cierre": return `<div class="slide color last" style="--bg:${tones.cierre}"><div class="end fit">${thanks(s.titulo, custom) ? "" : `<h1>${esc(s.titulo)}</h1>`}${s.subtitulo ? `<p>${esc(s.subtitulo)}</p>` : ""}</div><div class="score" role="status"></div></div>`;
      case "puntos": return interior(s, `<div class="body tall"><div class="grow fit" data-max="1.16" style="display:grid">${bullets(s.puntos, "", true)}</div>${s.destacado ? `<div class="callout" data-step>${esc(s.destacado)}</div>` : ""}</div>`);
      case "columnas": case "comparacion": return interior(s, `<div class="body"><div class="cols grow" style="--n:${s.columnas.length}">${s.columnas.map((c, i) => `<div class="col panel" style="--head:${s.tipo === "comparacion" && i % 2 ? "var(--accent)" : "var(--primary)"}">${c.titulo ? `<h3>${esc(c.titulo)}</h3>` : ""}<div class="fit" data-max="1.2">${groupBody(c)}</div></div>`).join("")}</div>${s.conclusion ? `<div class="callout">${esc(s.conclusion)}</div>` : ""}</div>`);
      case "cifras": { const long = Math.max(...s.cifras.map((c) => c.valor.length)), size = Math.min(150, Math.round((1760 / s.cifras.length - 100) / (long * 0.52))); return interior(s, `<div class="body"><div class="stats grow" style="--n:${s.cifras.length};--size:${size}px">${s.cifras.map((c) => `<div class="stat panel fit"><b>${esc(c.valor)}</b><span>${esc(c.etiqueta)}</span>${c.detalle ? `<p class="detail">${esc(c.detalle)}</p>` : ""}</div>`).join("")}</div></div>`); }
      case "tabla": return interior(s, `<div class="body"><div class="fit" data-max="1.4" style="max-height:100%"><div class="panel table">${table(s.encabezados, s.filas)}</div></div></div>`);
      case "grafico": {
        const { head, rows } = chartRows(s), legend = s.series.length > 1 ? `<ul class="legend">${s.series.map((x, i) => `<li><i style="background:${SERIES[i]}"></i>${esc(x.nombre)}</li>`).join("")}</ul>` : "";
        return interior(s, `<div class="chartbox panel">${chartSvg(s)}<div class="data">${table(head, rows)}</div></div><div class="aside fit"><div class="panel" style="display:flex;flex-direction:column;gap:22px">${s.mensaje ? `<p>${esc(s.mensaje)}</p>` : ""}${legend}${longUnit(s.unidad) ? `<small>Unidad: ${esc(s.unidad)}</small>` : ""}<button class="chip see">Ver datos</button></div></div>`);
      }
      case "linea_tiempo": return interior(s, `<div class="body"><div class="time grow fit" data-max="1.16" style="--n:${s.hitos.length}">${s.hitos.map((h) => `<div class="event" data-step><b>${esc(h.fecha)}</b><div class="panel tight"><strong>${esc(h.titulo)}</strong>${h.detalle ? `<span class="detail">${esc(h.detalle)}</span>` : ""}</div></div>`).join("")}</div></div>`);
      case "proceso": return interior(s, `<div class="body"><div class="steps grow fit" data-max="1.16" style="--n:${s.pasos.length}">${s.pasos.map((p, i) => `<div class="stepcard panel tight" data-step><i>${i + 1}</i><strong>${esc(p.titulo)}</strong>${p.detalle ? `<span class="detail">${esc(p.detalle)}</span>` : ""}</div>`).join("")}</div></div>`);
      case "cita": return `<div class="slide color q" style="--bg:${colors.primary}">${drawing(sections * 4 + 7)}<div class="quote fit"><blockquote>«${esc(s.texto)}»</blockquote>${s.autor ? `<cite>${esc(s.autor)}</cite>` : ""}</div>${seal}</div>`;
      case "imagen": {
        const text = s.texto || s.puntos.length, found = images.get(s.imagen.toLowerCase());
        const picture = found ? `<img alt="${esc(s.titulo)}" src="${uri(found.bytes, `image/${found.format}`)}">` : `<div class="missing panel">Imagen no disponible${s.imagen ? `: ${esc(s.imagen)}` : ""}</div>`;
        return interior(s, `<div class="pic${text ? "" : " full"}">${picture}</div>${text ? `<div class="pictext panel fit">${s.texto ? `<p>${esc(s.texto)}</p>` : ""}${s.puntos.length ? bullets(s.puntos, "small") : ""}</div>` : ""}`);
      }
      case "pregunta": return interior(s, `<div class="body" data-right="${s.correcta}"><div class="options grow">${s.opciones.map((o, i) => `<button class="option panel fit" data-n="${i}"><i>${"ABCDE"[i]}</i><span>${esc(o)}</span></button>`).join("")}</div><div class="answer panel fit" style="visibility:hidden;padding:18px 30px" role="status"><div><strong class="verdict"></strong>${esc(s.explicacion)}</div><button class="chip again" style="align-self:center">Reintentar</button></div></div>`);
      case "tarjetas": return interior(s, `<div class="body"><div class="cards grow" style="--n:${s.tarjetas.length === 4 ? 2 : Math.min(3, s.tarjetas.length)}">${s.tarjetas.map((t) => `<button class="card" aria-expanded="false"><span class="face front fit" data-max="1.4">${esc(t.frente)}</span><span class="face back fit" data-max="1.3"><small>${esc(t.frente)}</small>${esc(t.reverso)}</span></button>`).join("")}</div></div>`);
      case "pestanas": return interior(s, `<div class="body"><div class="tabs fit" role="tablist">${s.pestanas.map((p, i) => `<button class="tab" role="tab" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${esc(p.titulo)}</button>`).join("")}</div><div class="panels panel grow fit" data-max="1.16">${s.pestanas.map((p, i) => `<div role="tabpanel"${i ? "" : ' class="open"'}><h3>${esc(p.titulo)}</h3>${groupBody(p)}</div>`).join("")}</div></div>`);
    }
  };
  const slides = deck.diapositivas.map((s, i) => `<section class="frame" aria-roledescription="diapositiva" aria-label="${esc(s.titulo || `Diapositiva ${i + 1}`)}">${draw(s)}</section>`).join("\n");
  if (custom) { const logo = brand.dataUri("logo.png"); if (logo) used.set("logo", logo); }
  const background = (cls: string, file: string) => { const src = brand.dataUri(file); return src ? `${cls}{background-image:url(${src})}` : ""; };
  const css = [
    ...([400, 700] as const).map((w) => `@font-face{font-family:RC;font-weight:${w};src:url(${uri(webFont(w), "font/woff2")}) format("woff2")}`),
    `:root{--primary:${colors.primary};--accent:${colors.accent};--accent2:${colors.accent2};--dark:${tones.barra}}`, CSS,
    background(".slide.int", "interior.jpg"), background(".slide.cover", "portada.jpg"), background(".slide.last", "cierre.jpg"),
    // Una regla por figura: así cada imagen va una sola vez en el archivo.
    ...[...used].map(([id, src]) => `[data-art="${id}"]{content:url(${src})}`),
  ].filter(Boolean).join("\n");
  const notes = JSON.stringify(deck.diapositivas.map((s) => s.notas)).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${esc(deck.titulo)}</title><style>${css}</style></head>
<body${custom ? "" : ' class="plain"'}><main id="stage">
${slides}
</main>
<div id="bar"></div><div id="laser"></div><div id="black"></div><div id="tip" role="tooltip"></div><div id="toast" role="status"></div><div id="live" aria-live="polite" style="position:fixed;left:-9999px"></div>
<nav id="tools" aria-label="Controles">${ICONS.map(([id, name, d], i) => `${i === 1 ? '<span id="count"></span>' : ""}<button data-do="${id}" title="${name}" aria-label="${name}"><svg viewBox="0 0 24 24"><path d="${d}"/></svg></button>`).join("")}</nav>
<div class="dialog" id="index" role="dialog" aria-label="Índice"><div><h2>Índice</h2><ol></ol></div></div>
<div class="dialog" id="help" role="dialog" aria-label="Ayuda"><div tabindex="-1"><h2>Cómo presentar</h2><dl>${HELP.map(([k, t]) => `<dt>${k}</dt><dd>${t}</dd>`).join("")}</dl></div></div>
<script type="application/json" id="notes">${notes}</script>
<script>${JS}</script></body></html>`;
}
