import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Brand } from "../src/brand.ts";
import { chartSvg, scale } from "../src/slides/chart.ts";
import { toHtml } from "../src/slides/html.ts";
import { toPptx } from "../src/slides/pptx.ts";
import { parseDeck } from "../src/slides/schema.ts";
import type { ChatRequest, ProviderAdapter } from "../src/gateway/types.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

const requests: ChatRequest[] = [];
const DECK = '{"titulo":"Feria <b>2027</b>","diapositivas":[\n{"tipo":"portada","titulo":"Feria"},\n{"tipo":"imagen","titulo":"Afiche","imagen":"Foto.PNG"},\n{"tipo":"cierre","titulo":"Fin"}\n]}';
const adapter: ProviderAdapter = { async *stream(r) { requests.push(r); yield { type: "delta", text: `Lista.\n\n\`\`\`presentacion\n${DECK}\n\`\`\`` }; yield { type: "usage", usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } };
let app: App;
beforeAll(async () => { app = await makeApp(adapter); });
afterAll(() => app.close());
const types = (text: string) => parseDeck(text)?.diapositivas.map((s) => s.tipo);

test("un JSON dañado o cortado conserva las diapositivas completas", () => {
  const line = (n: number) => `{"tipo":"puntos","titulo":"T${n}","puntos":["a","b"]}`;
  expect(types(`{"titulo":"X","diapositivas":[\n${line(1)},\n${line(2)},\n{"tipo":"puntos","titulo":"cort`)).toEqual(["portada", "puntos", "puntos"]);
  expect(types(`{"titulo":"X","diapositivas":[${line(1)},${line(2)},]}`)).toHaveLength(3);
  // Una comilla sin escapar solo pierde su línea.
  expect(types(`{"titulo":"X","diapositivas":[\n${line(1)},\n{"tipo":"cita","titulo":"","texto":"dijo "hola" y ya"},\n${line(3)}\n]}`)!.filter((x) => x === "puntos")).toHaveLength(2);
  expect(parseDeck("no es una presentación")).toBeUndefined();
  expect(parseDeck("{}")).toBeUndefined();
});

test("los tipos desconocidos o incompletos se convierten en puntos y lo extenso se reparte", () => {
  const deck = parseDeck(JSON.stringify({ titulo: "X", diapositivas: [
    { tipo: "mapa mental", titulo: "Raro", ramas: ["uno", { nombre: "dos" }] }, { tipo: "grafico", titulo: "Sin datos", categorias: ["a"], series: [] , mensaje: "Algo" },
    { tipo: "puntos", titulo: "Largo", puntos: Array.from({ length: 8 }, (_, i) => `p${i}`) }, { tipo: "Línea de tiempo", titulo: "T", hitos: [{ fecha: 2026, titulo: "a" }, { fecha: "2027", titulo: "b" }] },
    { tipo: "pregunta", titulo: "?", opciones: ["A) uno", "B) dos"], correcta: "B" }, { tipo: "grafico", titulo: "G", grafico: "torta", categorias: ["a", "b"], series: [{ nombre: "s", valores: ["1.200", "45,5%"] }] },
  ] }))!.diapositivas;
  expect(deck.map((s) => s.tipo)).toEqual(["portada", "puntos", "puntos", "puntos", "puntos", "linea_tiempo", "pregunta", "grafico"]);
  expect(deck[1]).toMatchObject({ puntos: [{ texto: "uno" }, { texto: "dos" }] });
  expect(deck[4]).toMatchObject({ titulo: "Largo (continuación)", puntos: [{ texto: "p4" }, {}, {}, {}] });
  expect(deck[6]).toMatchObject({ opciones: ["uno", "dos"], correcta: 1 });
  expect(deck[7]).toMatchObject({ grafico: "dona", series: [{ valores: [1200, 45.5] }] });
});

test("el HTML es un solo archivo, sin enlaces externos y con el texto escapado", async () => {
  const deck = parseDeck(JSON.stringify({ titulo: "</title><script>alert(1)</script>", diapositivas: [{ tipo: "puntos", titulo: '<img src=x onerror="alert(1)">', puntos: ["</script>"], notas: "</script><b>" }] }))!;
  const html = toHtml(deck, new Brand(""), new Map());
  expect(html).not.toMatch(/<img src=x|<script>alert|(src|href)="https?:|url\(https?:/);
  expect(html.match(/<\/script>/g)).toHaveLength(2);
  expect(html).toContain("font/woff2;base64");
});

test("gráficos: escala con cero en barras, valores negativos y datos faltantes", () => {
  expect(scale([3, 97], true)).toMatchObject({ lo: 0, hi: 100 });
  expect(scale([-20, 50], true).ticks).toContain(0);
  for (const grafico of ["barras", "barras_horizontales", "lineas", "dona"] as const) {
    const svg = chartSvg({ tipo: "grafico", titulo: "T", notas: "", grafico, categorias: ["a", "b", "c"], series: [{ nombre: "s", valores: [grafico === "dona" ? 5 : -5, null, 0] }], unidad: "%", mensaje: "" });
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  }
});

test("el PowerPoint tiene cada parte declarada y texto editable", async () => {
  const deck = parseDeck(JSON.stringify({ titulo: "X & Y", diapositivas: [{ tipo: "tabla", titulo: "Tabla", encabezados: ["a", "b"], filas: [["1", "<2>"]] }, { tipo: "grafico", titulo: "G", grafico: "barras", categorias: ["a", "b"], series: [{ nombre: "s", valores: [1, 2] }], notas: "Nota" }, { tipo: "pregunta", titulo: "?", opciones: ["a", "b"], correcta: 1 }] }))!;
  const parts = unzipSync(await toPptx(deck, new Brand(""), new Map())), read = (p: string) => strFromU8(parts[p]!);
  const slides = Object.keys(parts).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  expect(slides).toHaveLength(5); // la respuesta de la pregunta va aparte
  expect(read("ppt/slides/slide2.xml")).toContain("&lt;2&gt;");
  expect(read("ppt/notesSlides/notesSlide3.xml")).toContain("Nota");
  for (const [, name] of read("[Content_Types].xml").matchAll(/PartName="\/([^"]+)"/g)) expect(parts[name!], name).toBeDefined();
  for (const p of Object.keys(parts).filter((x) => x.endsWith(".rels"))) for (const [, target] of read(p).matchAll(/Target="([^"]+)"/g)) {
    const from = p.replace(/_rels\/[^/]+$/, ""), path = new URL(target!, `file:///${from}`).pathname.slice(1);
    expect(parts[path], `${p} → ${target}`).toBeDefined();
  }
});

test("al pedir una presentación viajan las instrucciones, usa solo imágenes propias y queda en la biblioteca", async () => {
  const t = await makeTenant(["member", "member"]);
  const [me, other] = [await client(app, t.users[0]!.email), await client(app, t.users[1]!.email)];
  const session = async (n: number) => (await app.inject({ method: "POST", url: "/api/login", payload: { email: t.users[n]!.email, password: "clave-de-prueba-123" } })).cookies[0]!.value;
  const bytes = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "red" } }).png().toBuffer();
  await app.inject({ method: "POST", url: "/api/files?name=Foto.png", payload: bytes, headers: { "content-type": "application/octet-stream" }, cookies: { aiw_session: await session(0) } });
  const id = (await me("POST", "/conversations")).body.id;
  await me("POST", `/conversations/${id}/messages`, msg("Hola")); await app.services.runs.idle();
  expect(requests.at(-1)!.system).not.toContain("linea_tiempo");
  const messageId = (await me("POST", `/conversations/${id}/messages`, msg("Haz una presentación de la feria"))).body.assistantMessageId;
  await app.services.runs.idle();
  expect(requests.at(-1)!.system).toContain("linea_tiempo");
  await me("POST", `/conversations/${id}/messages`, msg("Cambia el título")); await app.services.runs.idle();
  expect(requests.at(-1)!.system).toContain("linea_tiempo"); // corregirla también las necesita

  const files = (await me("GET", "/files?type=slides")).body.files;
  expect(files[0]).toMatchObject({ name: "Feria b 2027 b.html", format: "presentacion" });
  expect((await me("GET", `/files/${files[0].id}/text`)).body[0].content).toBe(DECK);
  const mine = (await me("POST", "/slides/html", { content: DECK, messageId })).body.html;
  expect(mine).toContain('<img alt="Afiche" src="data:image/jpeg;base64,');
  // Otra persona no puede traer la imagen por su nombre.
  expect((await other("POST", "/slides/html", { content: DECK, messageId })).body.html).toContain("Imagen no disponible");
  const ppt = (await me("POST", "/slides/pptx", { content: DECK, messageId })).body;
  expect(ppt).toMatchObject({ format: "pptx" });
  expect((await me("POST", "/slides/pptx", { content: DECK, messageId })).body.id).toBe(ppt.id);
  expect((await me("POST", "/slides/pptx", { content: "nada" })).status).toBe(400);
});

test("una unidad larga se escribe una vez y no junto a cada cifra", () => {
  const deck = parseDeck(JSON.stringify({ titulo: "T", diapositivas: [{ tipo: "grafico", titulo: "G", grafico: "barras", categorias: ["A", "B"], series: [{ nombre: "S", valores: [15, 5] }], unidad: "Horas semanales" }] }))!;
  const chart = deck.diapositivas.find((s) => s.tipo === "grafico")!, text = [...chartSvg(chart as never).replace(/data-tip="[^"]*"/g, "").matchAll(/<text.*?<\/text>/g)].join("");
  expect(text).toContain("15");
  expect(text).not.toContain("Horas");
});
