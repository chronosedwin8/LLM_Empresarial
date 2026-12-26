import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Brand } from "../brand.ts";
import { xml } from "../export/docx.ts";
import { longUnit, SERIES } from "./chart.ts";
import { numeric, thanks } from "./html.ts";
import { baseParts, HEAD, notesMaster, NS } from "./pptx-base.ts";
import type { Deck, Group, Images, Point, Slide, SlideOf } from "./schema.ts";

/*
 * El mismo contenido y las mismas medidas que en HTML (lienzo de 1920 × 1080), con textos, tablas y gráficos editables.
 * Se abre la plantilla de la organización y se reemplazan sus diapositivas de muestra; patrón, diseños y tema quedan intactos.
 */
const E = (px: number) => Math.round(px * 6350);
const hex = (c: string) => c.replace("#", "").toUpperCase();
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
interface Para { text: string; size: number; bold?: boolean; color?: string; align?: "l" | "ctr" | "r"; bullet?: string; indent?: boolean; after?: number }
interface Box { x: number; y: number; w: number; h: number }
const INK = "#11181e", SOFT = "#46525d", LINE = "#d9dfe5";

/** Reduce los textos hasta que quepan. PowerPoint no ajusta solo al abrir, así que se estima con un ancho medio por letra. */
function fit(paras: Para[], w: number, h: number): Para[] {
  for (let k = 1; ; k -= 0.05) {
    const height = paras.reduce((n, p) => {
      const width = w - (p.bullet || p.indent ? 46 : 0), per = Math.max(4, width / (p.size * k * (p.bold ? 0.56 : 0.52)));
      let lines = 0;
      for (const part of p.text.split("\n")) { let used = 0; lines++; for (const word of part.split(" ")) { if (used && used + word.length > per) { lines++; used = 0; } used += word.length + 1; } }
      return n + lines * p.size * k * 1.2 + (p.after ?? 0) * k;
    }, 0);
    if (height <= h || k < 0.4) return paras.map((p) => ({ ...p, size: Math.max(20, p.size * k), after: (p.after ?? 0) * k }));
  }
}
const para = (p: Para) => `<a:p><a:pPr algn="${p.align ?? "l"}"${p.bullet ? ` marL="${E(46)}" indent="-${E(46)}"` : ` marL="${p.indent ? E(46) : 0}" indent="0"`}><a:lnSpc><a:spcPct val="95000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.round((p.after ?? 0) * 50)}"/></a:spcAft>${p.bullet ? `<a:buClr><a:srgbClr val="${hex(p.bullet)}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` : "<a:buNone/>"}</a:pPr>${p.text.split("\n").map((t, i) => `${i ? "<a:br/>" : ""}<a:r><a:rPr lang="es-CO" sz="${Math.round(p.size * 50)}" b="${p.bold ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${hex(p.color ?? INK)}"/></a:solidFill></a:rPr><a:t>${xml(t)}</a:t></a:r>`).join("")}</a:p>`;
const xfrm = (b: Box, tag = "a") => `<${tag}:xfrm><a:off x="${E(b.x)}" y="${E(b.y)}"/><a:ext cx="${E(b.w)}" cy="${E(b.h)}"/></${tag}:xfrm>`;

class Page {
  shapes: string[] = [];
  rels: { id: string; type: string; target: string }[] = [];
  bg = "";
  #ids = 1;
  link(type: string, target: string) { const found = this.rels.find((r) => r.target === target); if (found) return found.id; const id = `rId${this.rels.length + 1}`; this.rels.push({ id, type: `${REL}/${type}`, target }); return id; }
  add(make: (id: number) => string) { this.shapes.push(make(++this.#ids)); }
  text(name: string, b: Box, paras: Para[], o: { fill?: string; line?: string; geom?: string; anchor?: "t" | "ctr" | "b"; pad?: number; ph?: string } = {}) {
    const pad = o.pad ?? 0, body = fit(paras, b.w - pad * 2, b.h - pad * (pad > 20 ? 1.4 : 1));
    this.add((id) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name} ${id}"/><p:cNvSpPr>${o.ph ? '<a:spLocks noGrp="1"/>' : ""}</p:cNvSpPr><p:nvPr>${o.ph ? `<p:ph type="${o.ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(b)}<a:prstGeom prst="${o.geom ?? "rect"}"><a:avLst>${o.geom === "roundRect" ? `<a:gd name="adj" fmla="val ${Math.round((14 / Math.min(b.w, b.h)) * 100000)}"/>` : ""}</a:avLst></a:prstGeom>${o.fill ? `<a:solidFill><a:srgbClr val="${hex(o.fill)}"/></a:solidFill>` : "<a:noFill/>"}<a:ln${o.line ? ` w="19050"><a:solidFill><a:srgbClr val="${hex(o.line)}"/></a:solidFill>` : "><a:noFill/>"}</a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${E(pad)}" rIns="${E(pad)}" tIns="${E(pad * 0.7)}" bIns="${E(pad * 0.7)}" anchor="${o.anchor ?? "t"}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body.length ? body.map(para).join("") : '<a:p><a:endParaRPr lang="es-CO"/></a:p>'}</p:txBody></p:sp>`);
  }
  panel(b: Box, fill = "#ffffff", line = LINE) { this.text("Panel", b, [], { fill, line, geom: "roundRect" }); }
  picture(target: string, b: Box, alt = "") {
    const rid = this.link("image", target);
    this.add((id) => `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Imagen ${id}" descr="${xml(alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(b)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
  }
  table(b: Box, head: string[], rows: string[][], primary: string) {
    const all = head.some(Boolean) ? [head, ...rows] : rows, cols = rows[0]!.length;
    // Ancho según el texto de cada columna, con un mínimo para que ninguna palabra se parta.
    const weight = Array.from({ length: cols }, (_, i) => Math.min(42, Math.max(7, ...all.map((r) => r[i]!.length))) ** 0.8), sum = weight.reduce((a, c) => a + c, 0);
    const widths = weight.map((x) => Math.round((b.w * x) / sum));
    let size = 34, row = 0;
    for (; ; size -= 2) {
      const heights = all.map((r) => Math.max(...r.map((c, i) => Math.ceil((c.length * size * 0.55) / (widths[i]! - 44)) || 1)) * size * 1.22 + 26);
      row = Math.max(...heights);
      if (heights.reduce((a, c) => a + c, 0) <= b.h || size <= 20) { row = Math.min(row, Math.max(size * 1.22 + 26, b.h / all.length)); break; }
    }
    const side = (n: string) => `<a:${n} w="0"><a:noFill/></a:${n}>`, line = `<a:lnB w="12700"><a:solidFill><a:srgbClr val="${hex(LINE)}"/></a:solidFill></a:lnB>`;
    this.add((id) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tabla ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm({ ...b, h: row * all.length }, "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${all.length > rows.length ? ' firstRow="1"' : ""} bandRow="1"/><a:tblGrid>${widths.map((x) => `<a:gridCol w="${E(x)}"/>`).join("")}</a:tblGrid>${all.map((r, n) => {
      const top = n === 0 && all.length > rows.length;
      return `<a:tr h="${E(row)}">${r.map((c, i) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para({ text: c, size, bold: top, color: top ? "#ffffff" : INK, align: numeric(rows, i) ? "r" : "l" })}</a:txBody><a:tcPr marL="${E(22)}" marR="${E(22)}" marT="${E(10)}" marB="${E(10)}" anchor="ctr">${side("lnL")}${side("lnR")}${side("lnT")}${line}<a:solidFill><a:srgbClr val="${top ? hex(primary) : n % 2 ? "FFFFFF" : "F5F7F9"}"/></a:solidFill></a:tcPr></a:tc>`).join("")}</a:tr>`;
    }).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
  }
  chart(target: string, b: Box, alt: string) {
    const rid = this.link("chart", target);
    this.add((id) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Gráfico ${id}" descr="${xml(alt)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(b, "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`);
  }
}

const txPr = (size: number, color: string, bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${Math.round(size * 100)}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${hex(color)}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr>`;
export function chartXml(s: SlideOf<"grafico">, scale = 1) {
  const n = s.categorias.length, money = /^(\$|US\$|USD|COP|€)$/.test(s.unidad), quote = (t: string) => `"${t.replaceAll('"', "")}"`;
  const format = xml(money ? `${quote(`${s.unidad} `)}#,##0` : s.unidad && !longUnit(s.unidad) ? `#,##0.##${quote(` ${s.unidad}`)}` : "#,##0.##").replace(/#,##0\.##/, s.series.every((x) => x.valores.every((v) => v === null || Number.isInteger(v))) ? "#,##0" : "#,##0.0#");
  const dona = s.grafico === "dona", line = s.grafico === "lineas", solid = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`;
  const labels = dona || (!line && n * s.series.length <= 12) || (line && s.series.length === 1 && n <= 8);
  const dLbls = labels ? `<c:dLbls><c:numFmt formatCode="${dona ? "0%" : format}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${txPr(14 * scale, dona ? "#ffffff" : INK, true)}${dona ? "" : `<c:dLblPos val="${line ? "t" : "outEnd"}"/>`}<c:showLegendKey val="0"/><c:showVal val="${dona ? 0 : 1}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${dona ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>` : "";
  const cats = `<c:cat><c:strRef><c:f>Datos!$A$2:$A$${n + 1}</c:f><c:strCache><c:ptCount val="${n}"/>${s.categorias.map((c, i) => `<c:pt idx="${i}"><c:v>${xml(c)}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat>`;
  const series = s.series.map((x, k) => {
    const col = "BCDE"[k], color = SERIES[k]!;
    return `<c:ser><c:idx val="${k}"/><c:order val="${k}"/><c:tx><c:strRef><c:f>Datos!$${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xml(x.nombre || "Valor")}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr>${line ? `<a:ln w="38100" cap="rnd">${solid(color)}<a:round/></a:ln>` : dona ? "" : solid(color)}</c:spPr>${line ? `<c:marker><c:symbol val="circle"/><c:size val="8"/><c:spPr>${solid(color)}<a:ln w="12700">${solid("#ffffff")}</a:ln></c:spPr></c:marker>` : dona ? "" : '<c:invertIfNegative val="0"/>'}${dona ? s.categorias.map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr>${solid(SERIES[i]!)}<a:ln w="25400">${solid("#ffffff")}</a:ln></c:spPr></c:dPt>`).join("") : ""}${dLbls}${cats}<c:val><c:numRef><c:f>Datos!$${col}$2:$${col}$${n + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>${x.valores.map((v, i) => (v === null ? "" : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef></c:val>${line ? '<c:smooth val="0"/>' : ""}</c:ser>`;
  }).join("");
  const horizontal = s.grafico === "barras_horizontales";
  const axes = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${horizontal ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="12700">${solid("#9aa5af")}</a:ln></c:spPr>${txPr(14 * scale, SOFT)}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${horizontal && labels ? 1 : 0}"/><c:axPos val="${horizontal ? "t" : "l"}"/>${horizontal && labels ? "" : `<c:majorGridlines><c:spPr><a:ln w="9525">${solid("#e7ebef")}</a:ln></c:spPr></c:majorGridlines>`}<c:numFmt formatCode="${format}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txPr(13 * scale, SOFT)}<c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const plot = dona ? `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="60"/></c:doughnutChart>`
    : line ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>${axes}`
    : `<c:barChart><c:barDir val="${horizontal ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="55"/><c:overlap val="-3"/><c:axId val="111"/><c:axId val="222"/></c:barChart>${axes}`;
  return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}</c:plotArea>${dona || s.series.length > 1 ? `<c:legend><c:legendPos val="${dona ? "r" : "t"}"/><c:overlay val="0"/>${txPr(16 * scale, INK)}</c:legend>` : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}
export async function workbook(s: SlideOf<"grafico">) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Datos");
  sheet.addRow(["", ...s.series.map((x) => x.nombre || "Valor")]);
  s.categorias.forEach((c, i) => sheet.addRow([c, ...s.series.map((x) => x.valores[i])]));
  return new Uint8Array(await book.xlsx.writeBuffer() as ArrayBuffer);
}

export async function toPptx(deck: Deck, brand: Brand, images: Images): Promise<Buffer> {
  const { colors, deck: tones, art } = brand.info, custom = brand.custom, template = brand.file("presentacion.pptx");
  const parts: Record<string, Uint8Array> = template ? unzipSync(template) : baseParts();
  const read = (p: string) => strFromU8(parts[p]!), write = (p: string, t: string) => { parts[p] = strToU8(t); };
  for (const p of Object.keys(parts)) if (/^ppt\/(slides|media|charts|embeddings|notesSlides|notesMasters|comments)\/|^ppt\/revisionInfo|^docProps\/thumbnail/.test(p) && !(p.startsWith("ppt/media/") && usedByLayouts(p))) delete parts[p];
  function usedByLayouts(p: string) { const name = p.split("/").pop()!; return Object.keys(parts).some((r) => /slide(Layouts|Masters)\/_rels\//i.test(r) && read(r).includes(name)); }
  const layout = (type: string) => Object.keys(parts).filter((p) => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(p)).sort().find((p) => read(p).includes(`type="${type}"`))?.split("/").pop();
  const titleOnly = layout("titleOnly") ?? "slideLayout1.xml", cover = layout("title") ?? titleOnly;

  const media = new Map<string, string>();
  const image = (key: string, bytes: Buffer | undefined, ext: string) => { if (!bytes) return; if (!media.has(key)) { const name = `ai${media.size + 1}.${ext}`; media.set(key, `../media/${name}`); parts[`ppt/media/${name}`] = new Uint8Array(bytes); } return media.get(key)!; };
  const pages: { page: Page; layout: string; notes: string }[] = [], charts: SlideOf<"grafico">[] = [];
  let sections = 0;

  const background = (p: Page, file: string | undefined, color: string) => {
    const target = file && image(file, brand.file(file), "jpg");
    p.bg = target ? `<a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${p.link("image", target)}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` : `<a:solidFill><a:srgbClr val="${hex(color)}"/></a:solidFill>`;
  };
  const start = (s: Slide, file?: string, color = "#ffffff") => { const page = new Page(); background(page, file, color); pages.push({ page, layout: titleOnly, notes: s.notas }); return page; };
  const interior = (s: Slide, titulo = s.titulo) => {
    const p = start(s, "interior.jpg");
    if (!custom) p.text("Franja", { x: 0, y: 1060, w: 1920, h: 20 }, [], { fill: tones.barra });
    p.text("Título", { x: 80, y: 44, w: 1760, h: 124 }, [{ text: titulo, size: 60, bold: true }], { ph: "title", anchor: "ctr" });
    return p;
  };
  const drawing = (p: Page, n: number, w: number) => {
    const id = art[n % art.length], bytes = id ? brand.file(`linea/${id}.png`) : undefined, target = id && image(`art${id}`, bytes, "png");
    if (!target) return;
    const iw = bytes!.readUInt32BE(16), ih = bytes!.readUInt32BE(20), k = Math.min(w / iw, 760 / ih);
    p.picture(target, { x: 1830 - w + (w - iw * k) / 2, y: 540 - (ih * k) / 2, w: iw * k, h: ih * k });
  };
  const seal = (p: Page) => {
    const target = custom && image("logo", brand.file("logo.png"), "png");
    if (!target) return;
    p.text("Sello", { x: 66, y: 794, w: 498, h: 498 }, [], { fill: "#ffffff", geom: "ellipse" });
    p.picture(target, { x: 158, y: 860, w: 314, h: 314 * (523 / 900) }, brand.info.name);
  };
  const list = (items: Point[], size: number, color: string, bold = false): Para[] => items.flatMap((x) => [{ text: x.texto, size, bold, bullet: color, after: x.detalle ? 4 : size * 0.5 }, ...(x.detalle ? [{ text: `${x.detalle}`, size: size * 0.8, color: SOFT, indent: true, after: size * 0.55 }] : [])]);
  const callout = (p: Page, text: string, b: Box) => p.text("Mensaje", b, [{ text, size: 38, bold: true, color: "#ffffff" }], { fill: colors.primary, geom: "roundRect", anchor: "ctr", pad: 30 });
  const group = (g: Group, size: number, color: string): Para[] => [...(g.texto ? [{ text: g.texto, size, after: size * 0.6 }] : []), ...list(g.puntos, size, color)];
  const columns = (p: Page, items: Group[], b: Box, tone: (i: number) => string) => {
    const w = (b.w - 32 * (items.length - 1)) / items.length;
    items.forEach((c, i) => { const x = b.x + i * (w + 32), head = c.titulo ? 84 : 0; p.panel({ x, y: b.y, w, h: b.h }); if (head) p.text("Encabezado", { x, y: b.y, w, h: head }, [{ text: c.titulo, size: 40, bold: true, color: "#ffffff" }], { fill: tone(i), anchor: "ctr", pad: 28 }); p.text("Contenido", { x, y: b.y + head, w, h: b.h - head }, group(c, 36, tone(i)), { anchor: "ctr", pad: 30 }); });
  };
  const hero = (p: Page, s: { titulo: string; subtitulo: string }, w: number, ph: string) => {
    const t: Para = { text: s.titulo, size: 96, bold: true, color: "#ffffff" }, sub = s.subtitulo;
    p.text("Título", { x: 124, y: 110, w, h: sub ? 440 : 640 }, [t], { ph, anchor: sub ? "b" : "ctr" });
    if (sub) p.text("Subtítulo", { x: 124, y: 574, w, h: 176 }, [{ text: sub, size: 44, color: "#ffffff" }]);
  };

  for (const s of deck.diapositivas) switch (s.tipo) {
    case "portada": { const p = start(s, "portada.jpg", tones.portada); pages.at(-1)!.layout = cover; hero(p, s, custom ? 930 : 1500, cover === titleOnly ? "title" : "ctrTitle"); break; }
    case "seccion": { const n = sections++, p = start(s, undefined, n % 2 ? tones.portada : tones.cierre); drawing(p, n * 4 + 5, 660); hero(p, s, custom ? 930 : 1500, "title"); seal(p); break; }
    case "cierre": {
      const p = start(s, "cierre.jpg", tones.cierre), hide = thanks(s.titulo, custom), top = custom ? 366 : 380;
      p.text("Cierre", { x: 460, y: top, w: 1000, h: custom ? 172 : 320 }, [...(hide ? [] : [{ text: s.titulo, size: 72, bold: true, color: "#ffffff", align: "ctr" as const, after: 12 }]), ...(s.subtitulo ? [{ text: s.subtitulo, size: 38, color: "#ffffff", align: "ctr" as const }] : [])], { anchor: custom ? "b" : "ctr", ph: "title" });
      break;
    }
    case "puntos": { const p = interior(s); p.text("Contenido", { x: 80, y: 190, w: 1330, h: s.destacado ? 640 : 780 }, list(s.puntos, 44, colors.primary, true), { anchor: "ctr" }); if (s.destacado) callout(p, s.destacado, { x: 80, y: 860, w: 1330, h: 112 }); break; }
    case "columnas": case "comparacion": { const p = interior(s); columns(p, s.columnas, { x: 80, y: 190, w: 1760, h: s.conclusion ? 456 : 590 }, (i) => (s.tipo === "comparacion" && i % 2 ? colors.accent : colors.primary)); if (s.conclusion) callout(p, s.conclusion, { x: 80, y: 672, w: 1760, h: 108 }); break; }
    case "pestanas": columns(interior(s), s.pestanas, { x: 80, y: 190, w: 1760, h: 590 }, () => colors.primary); break;
    case "cifras": {
      const p = interior(s), n = s.cifras.length, w = (1760 - 32 * (n - 1)) / n, size = Math.min(130, (w - 60) / (Math.max(...s.cifras.map((c) => c.valor.length)) * 0.6));
      s.cifras.forEach((c, i) => { const x = 80 + i * (w + 32); p.panel({ x, y: 260, w, h: 440 }); p.text("Cifra", { x: x + 10, y: 310, w: w - 20, h: 160 }, [{ text: c.valor, size, bold: true, color: colors.primary, align: "ctr" }], { anchor: "ctr" }); p.text("Etiqueta", { x: x + 24, y: 484, w: w - 48, h: 196 }, [{ text: c.etiqueta, size: 38, bold: true, align: "ctr", after: 10 }, ...(c.detalle ? [{ text: c.detalle, size: 30, color: SOFT, align: "ctr" as const }] : [])]); });
      break;
    }
    case "tabla": interior(s).table({ x: 80, y: 190, w: 1760, h: 590 }, s.encabezados, s.filas, colors.primary); break;
    case "grafico": { const p = interior(s), aside = s.mensaje || longUnit(s.unidad); charts.push(s); p.panel({ x: 80, y: 190, w: aside ? 1340 : 1360, h: 790 }); p.chart(`../charts/chart${charts.length}.xml`, { x: 110, y: 210, w: 1290, h: 750 }, `${s.titulo}. ${s.mensaje}`); if (aside) p.text("Mensaje", { x: 1452, y: 330, w: 388, h: 320 }, [...(s.mensaje ? [{ text: s.mensaje, size: 36, bold: true }] : []), ...(longUnit(s.unidad) ? [{ text: `Unidad: ${s.unidad}`, size: 26 }] : [])], { fill: "#ffffff", line: LINE, geom: "roundRect", anchor: "ctr", pad: 28 }); break; }
    case "linea_tiempo": {
      const p = interior(s), n = s.hitos.length, w = (1760 - 28 * (n - 1)) / n;
      p.text("Línea", { x: 80, y: 281, w: 1760, h: 6 }, [], { fill: colors.primary });
      s.hitos.forEach((h, i) => { const x = 80 + i * (w + 28); p.text("Fecha", { x, y: 196, w, h: 64 }, [{ text: h.fecha, size: 38, bold: true, color: colors.accent }], { anchor: "b" }); p.text("Marca", { x, y: 267, w: 34, h: 34 }, [], { fill: colors.accent, line: "#ffffff", geom: "ellipse" }); p.text("Hito", { x, y: 330, w, h: 440 }, [{ text: h.titulo, size: 36, bold: true, after: 12 }, ...(h.detalle ? [{ text: h.detalle, size: 30, color: SOFT }] : [])], { fill: "#ffffff", line: LINE, geom: "roundRect", pad: 24 }); });
      break;
    }
    case "proceso": {
      const p = interior(s), n = s.pasos.length, w = (1760 - 54 * (n - 1)) / n;
      s.pasos.forEach((x, i) => { const left = 80 + i * (w + 54); p.panel({ x: left, y: 190, w, h: 580 }); p.text("Número", { x: left + 28, y: 220, w: 80, h: 80 }, [{ text: String(i + 1), size: 42, bold: true, color: "#ffffff", align: "ctr" }], { fill: colors.primary, geom: "ellipse", anchor: "ctr" }); p.text("Paso", { x: left, y: 316, w, h: 440 }, [{ text: x.titulo, size: 38, bold: true, after: 12 }, ...(x.detalle ? [{ text: x.detalle, size: 31, color: SOFT }] : [])], { pad: 28 }); if (i < n - 1) p.text("Flecha", { x: left + w + 14, y: 462, w: 26, h: 36 }, [], { fill: colors.accent, geom: "chevron" }); });
      break;
    }
    case "cita": { const p = start(s, undefined, colors.primary); drawing(p, sections * 4 + 7, 520); p.text("Cita", { x: 124, y: 110, w: custom ? 1080 : 1600, h: 480 }, [{ text: `«${s.texto}»`, size: 64, bold: true, color: "#ffffff" }], { ph: "title", anchor: "b" }); if (s.autor) p.text("Autor", { x: 124, y: 620, w: custom ? 1080 : 1600, h: 110 }, [{ text: s.autor, size: 38, color: "#ffffff" }]); seal(p); break; }
    case "imagen": {
      const p = interior(s), text = !!(s.texto || s.puntos.length), f = images.get(s.imagen.toLowerCase()), area = { x: 80, y: 190, w: text ? 1040 : 1330, h: 790 };
      const target = f && image(`img:${s.imagen.toLowerCase()}`, f.bytes, f.format);
      if (f && target) { const k = Math.min(area.w / f.width, area.h / f.height); p.picture(target, { x: area.x + (area.w - f.width * k) / 2, y: area.y + (area.h - f.height * k) / 2, w: f.width * k, h: f.height * k }, s.titulo); }
      else p.text("Imagen", { ...area, h: 480 }, [{ text: "Imagen no disponible", size: 36, color: SOFT, align: "ctr" }], { fill: "#ffffff", line: LINE, anchor: "ctr", geom: "roundRect" });
      if (text) p.text("Texto", { x: 1160, y: 190, w: 680, h: 590 }, group({ titulo: "", texto: s.texto, puntos: s.puntos }, 38, colors.primary), { fill: "#ffffff", line: LINE, geom: "roundRect", anchor: "ctr", pad: 32 });
      break;
    }
    case "pregunta": {
      // En PowerPoint la respuesta va en una segunda diapositiva.
      for (const answer of s.correcta >= 0 || s.explicacion ? [false, true] : [false]) {
        const p = interior(answer ? { ...s, notas: "" } : s), rows = Math.ceil(s.opciones.length / 2), h = Math.min(200, (answer ? 430 : 590) / rows - 28);
        s.opciones.forEach((o, i) => { const right = answer && i === s.correcta, b = { x: 80 + (i % 2) * 894, y: 190 + Math.floor(i / 2) * (h + 28), w: 866, h }; p.panel(b, right ? "#eaf6ee" : "#ffffff", right ? "#1c7c45" : LINE); p.text("Letra", { x: b.x + 28, y: b.y + h / 2 - 35, w: 70, h: 70 }, [{ text: right ? "✓" : "ABCDE"[i]!, size: 36, bold: true, color: "#ffffff", align: "ctr" }], { fill: right ? "#1c7c45" : colors.primary, geom: "ellipse", anchor: "ctr" }); p.text("Opción", { x: b.x + 122, y: b.y, w: b.w - 140, h }, [{ text: o, size: 40, bold: true }], { anchor: "ctr" }); });
        if (answer && s.explicacion) p.text("Explicación", { x: 80, y: 660, w: 1760, h: 120 }, [{ text: s.explicacion, size: 34 }], { fill: "#ffffff", line: LINE, geom: "roundRect", anchor: "ctr", pad: 28 });
      }
      break;
    }
    case "tarjetas": {
      const p = interior(s), n = s.tarjetas.length, cols = n === 4 ? 2 : Math.min(3, n), rows = Math.ceil(n / cols), w = (1760 - 28 * (cols - 1)) / cols, h = Math.min(420, (590 - 28 * (rows - 1)) / rows);
      s.tarjetas.forEach((t, i) => { const x = 80 + (i % cols) * (w + 28), y = 190 + Math.floor(i / cols) * (h + 28); p.panel({ x, y, w, h }); p.text("Frente", { x, y, w, h: 88 }, [{ text: t.frente, size: 38, bold: true, color: "#ffffff", align: "ctr" }], { fill: colors.primary, anchor: "ctr", pad: 20 }); p.text("Reverso", { x, y: y + 88, w, h: h - 88 }, [{ text: t.reverso, size: 34, align: "ctr" }], { anchor: "ctr", pad: 24 }); });
      break;
    }
  }

  // Ensamblado: partes, relaciones y tipos de contenido.
  const types: [string, string][] = [], P = "application/vnd.openxmlformats-officedocument.presentationml", relsFile = (rels: Page["rels"]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`).join("")}</Relationships>`;
  const noted = pages.some((p) => p.notes);
  if (noted) { for (const [path, text] of Object.entries(notesMaster(read("ppt/theme/theme1.xml")))) write(path, text); types.push(["/ppt/notesMasters/notesMaster1.xml", `${P}.notesMaster+xml`], ["/ppt/theme/theme9.xml", "application/vnd.openxmlformats-officedocument.theme+xml"]); }
  pages.forEach(({ page, layout: l, notes }, i) => {
    const n = i + 1;
    page.link("slideLayout", `../slideLayouts/${l}`);
    if (notes) {
      page.link("notesSlide", `../notesSlides/notesSlide${n}.xml`);
      write(`ppt/notesSlides/notesSlide${n}.xml`, `${HEAD}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Diapositiva"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notas"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notes.split("\n").map((t) => `<a:p><a:r><a:rPr lang="es-CO"/><a:t>${xml(t)}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
      write(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, relsFile([{ id: "rId1", type: `${REL}/notesMaster`, target: "../notesMasters/notesMaster1.xml" }, { id: "rId2", type: `${REL}/slide`, target: `../slides/slide${n}.xml` }]));
      types.push([`/ppt/notesSlides/notesSlide${n}.xml`, `${P}.notesSlide+xml`]);
    }
    write(`ppt/slides/slide${n}.xml`, `${HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr>${page.bg}<a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${page.shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr><p:transition><p:fade/></p:transition></p:sld>`);
    write(`ppt/slides/_rels/slide${n}.xml.rels`, relsFile(page.rels));
    types.push([`/ppt/slides/slide${n}.xml`, `${P}.slide+xml`]);
  });
  for (const [i, c] of charts.entries()) {
    const n = i + 1;
    write(`ppt/charts/chart${n}.xml`, chartXml(c)); parts[`ppt/embeddings/datos${n}.xlsx`] = await workbook(c);
    write(`ppt/charts/_rels/chart${n}.xml.rels`, relsFile([{ id: "rId1", type: `${REL}/package`, target: `../embeddings/datos${n}.xlsx` }]));
    types.push([`/ppt/charts/chart${n}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"]);
  }
  let ct = read("[Content_Types].xml").replace(/<Override PartName="\/ppt\/(slides|notesSlides|notesMasters|charts|revisionInfo)[^>]*>/g, "");
  for (const [ext, type] of [["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"], ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]]) if (!ct.includes(`Extension="${ext}"`)) ct = ct.replace(/(<Types[^>]*>)/, `$1<Default Extension="${ext}" ContentType="${type}"/>`);
  write("[Content_Types].xml", ct.replace("</Types>", `${types.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join("")}</Types>`));
  const slideRels = pages.map((_, i) => `<Relationship Id="aiS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join("");
  write("ppt/_rels/presentation.xml.rels", read("ppt/_rels/presentation.xml.rels").replace(/<Relationship [^>]*(relationships\/(slide|notesMaster|revisionInfo))"[^>]*\/>/g, "").replace("</Relationships>", `${slideRels}${noted ? `<Relationship Id="aiN" Type="${REL}/notesMaster" Target="notesMasters/notesMaster1.xml"/>` : ""}</Relationships>`));
  const ids = `<p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${300 + i}" r:id="aiS${i + 1}"/>`).join("")}</p:sldIdLst>`;
  write("ppt/presentation.xml", read("ppt/presentation.xml").replace(/<p:notesMasterIdLst>.*?<\/p:notesMasterIdLst>/s, "").replace(/<p:sldIdLst>.*?<\/p:sldIdLst>|<p:sldIdLst\/>/s, "").replace(/<p:extLst>.*?<\/p:extLst>(?=<\/p:presentation>)/s, "").replace("</p:sldMasterIdLst>", `</p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="aiN"/></p:notesMasterIdLst>' : ""}${ids}`));
  write("_rels/.rels", read("_rels/.rels").replace(/<Relationship [^>]*thumbnail[^>]*\/>/g, ""));
  write("docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(deck.titulo)}</dc:title><dc:creator>${xml(brand.info.name)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  return Buffer.from(zipSync(parts, { level: 6 }));
}
