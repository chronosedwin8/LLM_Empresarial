/*
 * Prepara la identidad de la organización a partir de su carpeta de marca. Los archivos quedan en BRAND_DIR, fuera del repositorio.
 * pnpm brand:import "<carpeta>" "<nombre>" <principal> <acento> <segundo acento> <oscuro>
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import sharp from "sharp";
import { loadConfig } from "../src/config.ts";

const [source, name, primary, accent, accent2, dark] = process.argv.slice(2);
if (!source || !name || ![primary, accent, accent2, dark].every((c) => /^#[0-9a-f]{6}$/i.test(c ?? ""))) {
  console.error('Uso: pnpm brand:import "<carpeta>" "<nombre>" "#azul" "#rojo" "#amarillo" "#negro"');
  process.exit(1);
}
const out = loadConfig({ DATABASE_URL: "-", ...process.env }).BRAND_DIR;
const all: string[] = (await readdir(source, { recursive: true })).filter((f) => !basename(f).startsWith("~$")).map((f) => join(source, f));
const find = (re: RegExp) => all.find((f) => re.test(basename(f).normalize("NFC")));
const need = (re: RegExp, what: string) => { const f = find(re); if (!f) throw new Error(`No se encontró ${what}.`); return f; };
await rm(join(out, "linea"), { recursive: true, force: true });
await mkdir(join(out, "linea"), { recursive: true });
const save = (file: string, data: Uint8Array | string) => writeFile(join(out, file), data);

// Membrete: el logo del encabezado ya es transparente; el pie trae los sellos y los datos de contacto.
const letter = await readFile(need(/membrete.*\.docx$/i, "el membrete de Word"));
await save("membrete.docx", letter);
const word = unzipSync(letter);
const part = (path: string) => { const d = word[path]; return d ? strFromU8(d) : ""; };
const imageOf = (path: string) => { const t = /media\/[^"]+/.exec(part(`word/_rels/${path}.rels`))?.[0]; return t ? word[`word/${t}`] : undefined; };
const parts = Object.keys(word).filter((f) => /^word\/(header|footer)\d*\.xml$/.test(f)).map((f) => basename(f));
const head = parts.find((f) => f.startsWith("header") && imageOf(f)), foot = parts.find((f) => f.startsWith("footer"));
const logo: Uint8Array = head ? imageOf(head)! : await readFile(need(/^logo\.(png|jpe?g)$/i, "el logo"));
await save("logo.png", await sharp(logo).trim().resize({ width: 900, withoutEnlargement: true }).png({ compressionLevel: 9, palette: true, quality: 95 }).toBuffer());
const seals = foot && imageOf(foot);
if (seals) await save("sellos.png", await sharp(seals).png({ compressionLevel: 9 }).toBuffer());
const footer = foot ? [...part(`word/${foot}`).matchAll(/<w:p[ >].*?<\/w:p>/gs)].map((p) => [...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)/g)].map((t) => t[1]).join("").trim()).filter(Boolean) : [];

// Versión blanca: la luminosidad del original pasa a ser la transparencia.
const white = await sharp(need(/^logo ?blanco\.(png|jpe?g)$/i, "el logo blanco")).flatten({ background: "#000" }).trim({ background: "#000", threshold: 40 }).resize({ width: 900, withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true });
const alpha = Buffer.from([...white.data].map((v) => (v < 24 ? 0 : v > 232 ? 255 : v)));
await save("logo-blanco.png", await sharp({ create: { width: white.info.width, height: white.info.height, channels: 3, background: "#fff" } }).joinChannel(alpha, { raw: { width: white.info.width, height: white.info.height, channels: 1 } }).png({ compressionLevel: 9 }).toBuffer());

// Presentación: portada, interior y cierre son las imágenes de la primera, segunda y última diapositiva.
const deck = await readFile(need(/\.pptx$/i, "la plantilla de PowerPoint"));
await save("presentacion.pptx", deck);
const ppt = unzipSync(deck), slides = Object.keys(ppt).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).length;
const colors: Record<string, string> = {};
for (const [i, file, key, x, y] of [[1, "portada.jpg", "portada", 0.05, 0.05], [2, "interior.jpg", "barra", 0.05, 0.985], [slides, "cierre.jpg", "cierre", 0.5, 0.5]] as const) {
  const media = /media\/[^"]+/.exec(strFromU8(ppt[`ppt/slides/_rels/slide${i}.xml.rels`]!))![0], image = ppt[`ppt/${media}`]!;
  await save(file, await sharp(image).resize({ width: 1600 }).jpeg({ quality: 82, mozjpeg: true }).toBuffer());
  const m = await sharp(image).metadata();
  const [r, g, b] = await sharp(image).extract({ left: Math.round(m.width * x), top: Math.round(m.height * y), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  colors[key] = `#${[r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("")}`;
}

// Línea gráfica: solo importa la forma; el color se aplica al usarla.
const art: string[] = [];
for (const f of all.filter((f) => /l[ií]nea gr[aá]fica/i.test(f.normalize("NFC")) && /\.png$/i.test(f)).sort()) {
  const id = `${/(\d+)\.png$/i.exec(f)?.[1] ?? art.length + 1}`;
  await save(`linea/${id}.png`, await sharp(f).trim().resize(520, 520, { fit: "inside" }).png({ compressionLevel: 9, palette: true, colours: 32 }).toBuffer());
  art.push(id);
}
await save("marca.json", JSON.stringify({ name, colors: { primary, accent, accent2, dark }, deck: colors, footer, art }, null, 2));
console.log(`Identidad de ${name} guardada en ${out}: ${art.length} dibujos, colores de la plantilla ${Object.values(colors).join(", ")}.`);
console.log(footer.join("\n"));
