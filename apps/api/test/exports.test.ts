import { strFromU8, unzipSync } from "fflate";
import ExcelJS from "exceljs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocumentProxy, extractText } from "unpdf";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Brand } from "../src/brand.ts";
import { blocksOf, exportBlocks, titleOf } from "../src/export/index.ts";
import { parseCell } from "../src/export/xlsx.ts";
import type { ProviderAdapter } from "../src/gateway/types.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

const TEXT = "Claro, aquí tienes la circular:\n\n# Circular Nº 5\n\n**Para:** familias\n\n1. Uno\n2. Dos\n\n| Rubro | Valor |\n|---|---:|\n| =1+1 | $ 1.250.000 |\n| Niñez & <arte> | 45,5% |\n\n¿Quieres que la ajuste?";
const adapter: ProviderAdapter = { async *stream() { yield { type: "delta", text: TEXT }; yield { type: "usage", usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } };
let app: App;
beforeAll(async () => { app = await makeApp(adapter); });
afterAll(() => app.close());

test("números, dinero, porcentajes y fechas pasan a Excel como valores; lo dudoso queda como texto", () => {
  const v = (s: string, us = false) => parseCell(s, us).value;
  expect([v("$ 1.250.000"), v("45,5%"), v("3,75"), v("3.5"), v("1.234"), v("-1.000,50"), v("(200)"), v("1,234,567"), v("USD 1,234.50"), v("1045678901")]).toEqual([1250000, 0.455, 3.75, 3.5, 1234, -1000.5, -200, 1234567, 1234.5, 1045678901]);
  expect(v("1,234", true)).toBe(1234);
  expect(v("20/01/2027")).toEqual(new Date(Date.UTC(2027, 0, 20)));
  for (const text of ["1,234", "0123", "31/02/2027", "=1+1", "3 niños", "10-12", "322 9060", "1.2.3", ""]) expect(v(text)).toBe(text);
  expect(parseCell("2026").format).toBe("0");
});

test("la respuesta se descarga sin los comentarios del asistente y queda en la biblioteca", async () => {
  const t = await makeTenant(["member", "member"]);
  const [me, other] = [await client(app, t.users[0]!.email), await client(app, t.users[1]!.email)];
  const id = (await me("POST", "/conversations")).body.id;
  const messageId = (await me("POST", `/conversations/${id}/messages`, msg("Haz una circular"))).body.assistantMessageId;
  await app.services.runs.idle();
  const doc = (await me("POST", "/exports", { messageId, format: "docx" })).body;
  expect(doc.name).toBe("Circular Nº 5.docx");
  expect((await me("POST", "/exports", { messageId, format: "docx" })).body.id).toBe(doc.id);
  const download = await app.inject({ url: `/api/files/${doc.id}`, cookies: { aiw_session: (await app.inject({ method: "POST", url: "/api/login", payload: { email: t.users[0]!.email, password: "clave-de-prueba-123" } })).cookies[0]!.value } });
  const xml = strFromU8(unzipSync(download.rawPayload)["word/document.xml"]!);
  expect(xml).toContain("Circular Nº 5");
  expect(xml.replace(/<[^>]+>/g, "")).toContain("Niñez &amp; &lt;arte&gt;");
  expect(xml).not.toMatch(/Claro, aquí|Quieres que/);
  for (const format of ["pdf", "xlsx"]) expect((await me("POST", "/exports", { messageId, format })).status).toBe(200);
  expect((await me("GET", "/files?origin=generated")).body.files).toHaveLength(3);
  expect((await other("POST", "/exports", { messageId, format: "docx" })).status).toBe(404);
  expect((await me("POST", "/exports", { content: "Sin tablas", name: "a.md", format: "xlsx" })).status).toBe(400);
  expect((await me("POST", "/exports", { format: "pdf" })).status).toBe(400);
});

test("PDF y Excel se pueden volver a leer", async () => {
  const brand = new Brand(""), blocks = blocksOf(TEXT, "md", "x", true);
  const pdf = await exportBlocks(blocks, "pdf", titleOf(blocks, "x"), brand);
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
  expect(text).toContain("Niñez & <arte>");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await exportBlocks(blocksOf('a;b\n"x;1";2\n=cmd;3', "csv", "Datos"), "xlsx", "Datos", brand) as never);
  const sheet = book.worksheets[0]!;
  expect([sheet.getCell("A4").value, sheet.getCell("B4").value, sheet.getCell("A5").value, sheet.getCell("A5").type]).toEqual(["x;1", 2, "=cmd", ExcelJS.ValueType.String]);
});

test("la identidad es pública solo en lo necesario y el membrete conserva encabezado, pie y márgenes", async () => {
  const get = (url: string) => app.inject({ url });
  expect((await get("/api/brand")).json()).toMatchObject({ custom: false, art: [], files: [] });
  const dir = await mkdtemp(join(tmpdir(), "marca-")), blank = unzipSync(await exportBlocks([], "docx", "x", new Brand("")));
  const { zipSync, strToU8 } = await import("fflate");
  const section = '<w:sectPr><w:headerReference w:type="default" r:id="rId9"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1000" w:right="1700" w:bottom="1000" w:left="1700"/></w:sectPr>';
  blank["word/document.xml"] = strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/>${section}</w:body></w:document>`);
  blank["word/header1.xml"] = strToU8("<w:hdr>LOGO</w:hdr>");
  await writeFile(join(dir, "membrete.docx"), zipSync(blank));
  await writeFile(join(dir, "logo.png"), "x");
  await writeFile(join(dir, "marca.json"), JSON.stringify({ name: "Colegio", colors: { primary: "#112233", accent: "#445566", accent2: "#778899", dark: "#000000" }, deck: { portada: "#112233", barra: "#000000", cierre: "#112233" }, footer: [], art: [] }));
  const out = unzipSync(await exportBlocks(blocksOf("Hola", "md", "x"), "docx", "x", new Brand(dir)));
  expect(strFromU8(out["word/document.xml"]!)).toContain(section);
  expect(strFromU8(out["word/header1.xml"]!)).toContain("LOGO");
  const branded = await makeApp(adapter, "simulated", { BRAND_DIR: dir });
  try {
    expect((await branded.inject({ url: "/api/brand" })).json()).toMatchObject({ custom: true, name: "Colegio", files: ["logo.png"] });
    expect((await branded.inject({ url: "/api/brand/logo.png" })).statusCode).toBe(200);
    for (const f of ["marca.json", "membrete.docx", "..%2Fmarca.json", "linea-01.png"]) expect((await branded.inject({ url: `/api/brand/${f}` })).statusCode).toBe(404);
  } finally { await branded.close(); }
});
