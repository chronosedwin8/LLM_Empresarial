import PDFDocument from "pdfkit";
import { printFont, type Brand } from "../brand.ts";
import { chartSvg, SERIES } from "../slides/chart.ts";
import { plain, type Block, type Run } from "./blocks.ts";

/** Parte del ancho que ocupa un gráfico. */
const CHART = 0.78;
const PAGE = { width: 612, height: 792 }, SIDE = 72;
const SWAP: Record<string, string> = { "→": "->", "←": "<-", "≥": ">=", "≤": "<=", "≠": "!=", "☐": "[ ]", "☑": "[x]", "\u202f": " ", "\u2009": " ", "‑": "-" };

/** PDF con las mismas imágenes y medidas del membrete de Word. No necesita Office en el servidor. */
export function toPdf(blocks: Block[], title: string, brand: Brand): Promise<Buffer> {
  const logo = brand.file("logo.png"), seals = brand.file("sellos.png"), { footer, colors } = brand.info;
  const top = logo ? 140 : 64, foot = (seals ? 80 : 0) + footer.length * 11, bottom = foot ? foot + 42 : 60;
  const doc = new PDFDocument({ size: "LETTER", bufferPages: true, margins: { top, bottom, left: SIDE, right: SIDE }, info: { Title: title, Author: brand.info.name || "AI Workspace" }, lang: "es" });
  const parts: Buffer[] = [], done = new Promise<Buffer>((ok, no) => { doc.on("data", (d) => parts.push(d)); doc.on("end", () => ok(Buffer.concat(parts))); doc.on("error", no); });
  for (const [name, w, s] of [["n", 400, false], ["b", 700, false], ["i", 400, true], ["bi", 700, true]] as const) doc.registerFont(name, printFont(w, s));
  doc.font("n");
  const has = (c: string) => { const f = (doc as unknown as { _font: { font: { hasGlyphForCodePoint(n: number): boolean } } })._font.font; return f.hasGlyphForCodePoint(c.codePointAt(0)!); };
  /** La fuente no trae emojis ni algunos símbolos: se cambian por texto o se quitan, en lugar de dibujar recuadros. */
  const clean = (s: string) => [...s.replace(/\t/g, "    ")].map((c) => (c === "\n" || has(c) ? c : (SWAP[c] ?? ""))).join("").replace(/ {2,}(?=\S)/g, " ");
  /** En una celda, una marca sola es la respuesta. */
  const mark = (s: string) => (/^[✓✔✅☑]\ufe0f?$/u.test(s.trim()) ? "Sí" : /^[✗✘❌]\ufe0f?$/u.test(s.trim()) ? "No" : clean(s));
  const face = (r: Run) => (r.bold ? (r.italic ? "bi" : "b") : r.italic ? "i" : "n");
  const width = PAGE.width - 2 * SIDE, limit = PAGE.height - bottom;
  const room = (h: number) => { if (doc.y + h > limit && doc.y > top) doc.addPage(); };

  function write(runs: Run[], o: { size: number; x?: number; width?: number; color?: string; bold?: boolean; italic?: boolean; gap?: number }) {
    const list = runs.map((r) => ({ ...r, text: clean(r.text), bold: r.bold || o.bold, italic: r.italic || o.italic })).filter((r) => r.text);
    const x = o.x ?? SIDE;
    // Cada salto de línea empieza otro bloque: encadenar fragmentos con saltos los perdía.
    const lines: (typeof list)[] = [[]];
    for (const r of list) r.text.split("\n").forEach((text, i) => { if (i) lines.push([]); if (text) lines.at(-1)!.push({ ...r, text }); });
    for (const line of lines) {
      if (!line.length) { doc.y += o.size; continue; }
      line.forEach((r, i) => {
        doc.font(face(r)).fontSize(o.size).fillColor(r.href ? colors.primary : (o.color ?? "#1a1f26"));
        const opts = { width: o.width ?? width, lineGap: 2.5, continued: i < line.length - 1, underline: !!r.href, strike: !!r.strike, link: r.href ?? null } as PDFKit.Mixins.TextOptions;
        if (i) doc.text(r.text, opts); else doc.text(r.text, x, doc.y, opts);
      });
    }
    doc.x = SIDE; doc.y += o.gap ?? 7;
  }

  function table(b: Extract<Block, { type: "table" }>) {
    const n = b.head.length, size = n > 6 ? 8 : 9.5, pad = 5;
    doc.font("b").fontSize(size);
    const cells = [b.head, ...b.rows].map((r) => Array.from({ length: n }, (_, i) => ({ text: mark(plain(r[i] ?? [])), bold: !!r[i]?.length && r[i]!.every((x) => x.bold) })));
    // Cada columna recibe al menos su palabra más larga; el resto se reparte según el contenido.
    const min = b.head.map((_, i) => Math.min(width / 2, Math.max(24, ...cells.flatMap((r) => r[i]!.text.split(/\s+/)).map((w) => doc.widthOfString(w))) + 2 * pad + 1));
    const want = b.head.map((_, i) => Math.min(width * 0.6, Math.max(...cells.map((r) => doc.widthOfString(r[i]!.text.split("\n")[0]!))) + 2 * pad + 1));
    const minimum = min.reduce((a, c) => a + c, 0), extra = want.map((w, i) => Math.max(0, w - min[i]!)), more = extra.reduce((a, c) => a + c, 0) || 1;
    const cols = minimum >= width ? min.map((m) => (m / minimum) * width) : min.map((m, i) => m + (extra[i]! / more) * (width - minimum));
    if (more === 1) cols.forEach((_, i) => { cols[i] = (min[i]! / minimum) * width; });
    const height = (r: (typeof cells)[number], head: boolean) => Math.max(...r.map((c, i) => doc.font(head || c.bold ? "b" : "n").fontSize(size).heightOfString(c.text || " ", { width: cols[i]! - 2 * pad, lineGap: 1.5 }))) + 2 * pad;
    const draw = (r: (typeof cells)[number], y0: number, h: number, head: boolean, odd: boolean) => {
      let x = SIDE;
      r.forEach((c, i) => {
        doc.lineWidth(0.5).rect(x, y0, cols[i]!, h).fillAndStroke(head ? colors.primary : odd ? "#f4f6f9" : "#ffffff", "#c9d0da");
        doc.fillColor(head ? "#ffffff" : "#1a1f26").font(head || c.bold ? "b" : "n").fontSize(size).text(c.text, x + pad, y0 + pad, { width: cols[i]! - 2 * pad, height: h - pad, lineGap: 1.5, align: b.align[i] ?? "left" });
        x += cols[i]!;
      });
      doc.x = SIDE; doc.y = y0 + h;
    };
    const headH = height(cells[0]!, true);
    room(headH + (cells[1] ? Math.min(height(cells[1], false), 120) : 0));
    draw(cells[0]!, doc.y, headH, true, false);
    cells.slice(1).forEach((r, y) => {
      const h = Math.min(height(r, false), limit - top - headH);
      if (doc.y + h > limit) { doc.addPage(); draw(cells[0]!, doc.y, headH, true, false); }
      draw(r, doc.y, h, false, y % 2 === 1);
    });
    doc.y += 12;
  }

  /** Alto de lo que sigue a un título, para no dejarlo solo al final de una página. */
  const following = (at: number): number => { const b = blocks[at + 1]; return b?.type === "heading" ? 30 + following(at + 1) : b?.type === "chart" ? width * CHART * 0.54 + 8 : b?.type === "table" && b.rows.length <= 8 ? 19.5 * (b.rows.length + 1) : 0; };
  /** Dibuja el mismo SVG de las presentaciones. Solo entiende las figuras que produce `chartSvg`. */
  function chart(b: Extract<Block, { type: "chart" }>) {
    const many = b.chart.series.length > 1, svg = chartSvg(b.chart), k = (width * CHART) / 1300, h = 700 * k, x0 = SIDE + (width * (1 - CHART)) / 2;
    room(h + (many ? 24 : 0) + 4);
    if (many) { let x = SIDE; b.chart.series.forEach((s, i) => { doc.rect(x, doc.y + 1, 8, 8).fill(SERIES[i]!); doc.fillColor("#1a1f26").font("n").fontSize(9.5); const y = doc.y; doc.text(clean(s.nombre), x + 12, y, { lineBreak: false }); x += 28 + doc.widthOfString(clean(s.nombre)); doc.y = y; }); doc.y += 20; }
    const y0 = doc.y, attr = (t: string, n: string) => new RegExp(` ${n}="([^"]*)"`).exec(t)?.[1], num = (t: string, n: string) => Number(attr(t, n) ?? 0);
    const LINES: Record<string, string> = { grid: "#e3e7ec", base: "#9aa5af" }, unescape = (t: string) => t.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
    doc.save().translate(x0, y0).scale(k);
    for (const [, tag, a, inner] of svg.matchAll(/<(path|line|rect|circle|text)\b([^>]*?)(?:\/>|>(?:(.*?)<\/text>)?)/gs) as Iterable<[string, string, string, string]>) {
      const cls = attr(a!, "class") ?? "";
      if (tag === "line" && LINES[cls]) doc.moveTo(num(a!, "x1"), num(a!, "y1")).lineTo(num(a!, "x2"), num(a!, "y2")).lineWidth(2).stroke(LINES[cls]);
      else if (tag === "path") { doc.path(attr(a!, "d")!); if (cls === "line") doc.lineWidth(5).lineJoin("round").stroke(attr(a!, "stroke")!); else if (attr(a!, "stroke")) doc.lineWidth(4).fillAndStroke(attr(a!, "fill")!, "#ffffff"); else doc.fill(attr(a!, "fill")!); }
      else if (tag === "rect" && attr(a!, "fill") !== "transparent") doc.roundedRect(num(a!, "x"), num(a!, "y"), num(a!, "width"), num(a!, "height"), 5).fill(attr(a!, "fill")!);
      else if (tag === "circle") doc.circle(num(a!, "cx"), num(a!, "cy"), 8).lineWidth(3).fillAndStroke(attr(a!, "fill")!, "#ffffff");
      else if (tag === "text") {
        const size = cls === "big" ? 76 : cls === "lg" ? 30 : 26, bold = cls === "big" || cls === "val", lines = inner!.includes("<tspan") ? [...inner!.matchAll(/<tspan[^>]*>(.*?)<\/tspan>/g)].map((m) => m[1]!) : [inner!];
        doc.font(bold ? "b" : "n").fontSize(size).fillColor(bold || cls === "lg" ? "#11181e" : "#46525d");
        lines.forEach((l, i) => { const text = clean(unescape(l)), w = doc.widthOfString(text), anchor = attr(a!, "text-anchor"), x = num(a!, "x") - (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0); doc.text(text, x, num(a!, "y") + i * 28 - size * 0.93, { lineBreak: false }); });
      }
    }
    doc.restore(); doc.x = SIDE; doc.y = y0 + h + 6;
  }

  for (const [at, b] of blocks.entries()) switch (b.type) {
    case "chart": chart(b); break;
    case "heading": { const size = [20, 15, 12.5][b.level - 1]!; if (doc.y > top) doc.y += b.level === 1 ? 6 : 8; room(Math.max(size * 4, size * 2 + following(at))); write(b.runs, { size, bold: true, color: b.level === 3 ? "#11181e" : colors.primary, gap: 5 }); break; }
    case "paragraph": {
      if (!b.quote) { room(30); write(b.runs, { size: 11 }); break; }
      room(40); const y = doc.y, page = doc.bufferedPageRange().count; write(b.runs, { size: 11, x: SIDE + 14, width: width - 14, italic: true, color: "#3b4552" });
      if (doc.bufferedPageRange().count === page) doc.rect(SIDE, y, 2.5, doc.y - y - 8).fill(colors.primary);
      break;
    }
    case "item": {
      room(18); const x = SIDE + 16 + b.level * 18, sign = b.ordered ? (b.level === 1 ? `${String.fromCharCode(96 + (((b.n - 1) % 26) + 1))}.` : `${b.n}.`) : b.level % 2 ? "–" : "•", y = doc.y;
      doc.font("n").fontSize(11).fillColor(colors.primary).text(sign, x - 16, y, { width: 16, lineBreak: false }); doc.y = y;
      write(b.runs, { size: 11, x, width: width - (x - SIDE), gap: blocks[at + 1]?.type === "item" ? 3 : 9 }); break;
    }
    case "table": table(b); break;
    case "code": room(30); write([{ text: b.text }], { size: 9, x: SIDE + 8, width: width - 8, color: "#3b4552" }); break;
    case "rule": room(16); doc.moveTo(SIDE, doc.y + 4).lineTo(SIDE + width, doc.y + 4).lineWidth(0.7).stroke("#c9d0da"); doc.y += 14; break;
  }

  const { count } = doc.bufferedPageRange();
  for (let p = 0; p < count; p++) {
    doc.switchToPage(p);
    doc.page.margins.bottom = 0; // el pie se escribe dentro del margen
    if (logo) doc.image(logo, SIDE, 35, { fit: [125, 87] });
    let y = PAGE.height - 34 - foot;
    if (seals) { doc.image(seals, (PAGE.width - 442) / 2, y, { width: 442 }); y += 80; }
    doc.font("n").fontSize(8).fillColor("#000000");
    for (const line of footer) { doc.text(clean(line), SIDE, y, { width, align: "center", lineBreak: false }); y += 11; }
    if (count > 1) doc.fillColor("#566070").text(`${p + 1} / ${count}`, PAGE.width - SIDE - 40, PAGE.height - 26, { width: 40, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}
