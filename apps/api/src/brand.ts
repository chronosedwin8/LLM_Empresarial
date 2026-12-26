import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notFound } from "./errors.ts";

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const schema = z.object({
  name: z.string(),
  colors: z.object({ primary: hex, accent: hex, accent2: hex, dark: hex }),
  /** Colores muestreados de la plantilla de presentaciones, para que las diapositivas propias no desentonen. */
  deck: z.object({ portada: hex, barra: hex, cierre: hex }),
  footer: z.array(z.string()), art: z.array(z.string().regex(/^[\w-]+$/)),
});
const NEUTRAL: z.infer<typeof schema> = {
  name: "", colors: { primary: "#1f4e79", accent: "#b5482f", accent2: "#e0b13a", dark: "#16202b" },
  deck: { portada: "#1f4e79", barra: "#16202b", cierre: "#1f4e79" }, footer: [], art: [],
};
const PUBLIC = ["logo.png", "logo-blanco.png", "portada.jpg"];
const require = createRequire(import.meta.url);

/** Identidad de la organización. Se lee al arrancar; sin carpeta de marca, `custom` es falso y no hay imágenes. */
export class Brand {
  custom: boolean;
  info: z.infer<typeof schema>;
  #dir: string;
  #cache = new Map<string, Buffer | undefined>();
  constructor(dir: string) {
    this.#dir = dir;
    this.custom = !!dir && existsSync(join(dir, "marca.json"));
    this.info = this.custom ? schema.parse(JSON.parse(readFileSync(join(dir, "marca.json"), "utf8"))) : NEUTRAL;
  }
  /** Datos públicos de la institución: no son personales y no se ocultan. */
  get institution() { return [this.info.name, ...this.info.footer].join("\n"); }
  file(name: string): Buffer | undefined {
    if (!this.custom) return;
    if (!this.#cache.has(name)) { const path = join(this.#dir, name); this.#cache.set(name, existsSync(path) ? readFileSync(path) : undefined); }
    return this.#cache.get(name);
  }
  dataUri(name: string) { const b = this.file(name); return b && `data:image/${name.endsWith(".png") ? "png" : "jpeg"};base64,${b.toString("base64")}`; }
}

/** Roboto Condensed, de licencia libre: woff2 para HTML. */
const fonts = new Map<string, Buffer>();
const load = (path: string) => { if (!fonts.has(path)) fonts.set(path, readFileSync(require.resolve(path))); return fonts.get(path)!; };
export const webFont = (weight: 400 | 700, style: "normal" | "italic" = "normal") => load(`@fontsource/roboto-condensed/files/roboto-condensed-latin-${weight}-${style}.woff2`);
/** TTF para PDF: la biblioteca que lo crea no incrusta bien las tildes desde woff2. */
export const printFont = (weight: 400 | 700, italic = false) => {
  const name = `${weight === 400 ? "400Regular" : "700Bold"}${italic ? "_Italic" : ""}`;
  return load(`@expo-google-fonts/roboto-condensed/${name}/RobotoCondensed_${name}.ttf`);
};

/** Sin sesión: la pantalla de entrada también muestra la identidad. Solo expone el nombre, los colores y las imágenes públicas. */
export function brandRoutes(app: FastifyInstance, brand: Brand) {
  const { name, colors, art } = brand.info;
  app.get("/brand", async () => ({ custom: brand.custom, name, colors, art: brand.custom ? art : [], files: PUBLIC.filter((f) => brand.file(f)) }));
  app.get("/brand/:file", async (req, reply) => {
    const { file } = z.object({ file: z.string().max(60) }).parse(req.params);
    const id = /^linea-([\w-]+)\.png$/.exec(file)?.[1];
    const data = PUBLIC.includes(file) ? brand.file(file) : id && art.includes(id) ? brand.file(`linea/${id}.png`) : undefined;
    if (!data) throw notFound();
    return reply.type(file.endsWith(".png") ? "image/png" : "image/jpeg").header("cache-control", "public, max-age=3600").send(data);
  });
}
