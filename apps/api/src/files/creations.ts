// Compartido con la interfaz: sin dependencias de Node.
import { marked } from "marked";

export interface Creation { name: string; lang: string; text: string; /** Original de un archivo guardado. */ href?: string; /** null = solo código y descarga. */ kind: "page" | "drawing" | "document" | "slides" | null; named: boolean }
const EXT: Record<string, string> = { python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", jsx: "jsx", tsx: "tsx", vue: "vue", html: "html", css: "css", svg: "svg", sql: "sql", json: "json", xml: "xml", yaml: "yaml", yml: "yml", csv: "csv", markdown: "md", md: "md", java: "java", c: "c", cpp: "cpp", "c++": "cpp", csharp: "cs", cs: "cs", "c#": "cs", php: "php", ruby: "rb", go: "go", rust: "rs", kotlin: "kt", swift: "swift", r: "r", bash: "sh", sh: "sh", shell: "sh", powershell: "ps1", ps1: "ps1", batch: "bat", bat: "bat", vba: "bas", vb: "vb", ini: "ini", toml: "toml" };

/** Lenguaje del bloque, y formato en la biblioteca, de una presentación. */
export const SLIDES = "presentacion";
export const extension = (name: string) => name.split(".").pop()!.toLowerCase();
export function describe(info: string | undefined, text: string, position: number): Creation {
  const [first = "", ...rest] = (info ?? "").trim().split(/\s+/);
  const lang = first.toLowerCase();
  if (lang === SLIDES) return { name: `${/"titulo"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(text)?.[1]?.replace(/[^\p{L}\d _-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70).trim() || "Presentación"}.html`, lang, text, kind: "slides", named: true };
  const given = rest.join(" ").match(/[\p{L}\d_-]+(?:\.[\w-]+)+/u)?.[0];
  const svg = lang === "svg" || (["", "xml", "html"].includes(lang) && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text));
  const ext = svg ? "svg" : (given ? extension(given) : undefined) ?? EXT[lang] ?? "txt";
  const kind = ext === "svg" ? "drawing" : ext === "html" || ext === "htm" ? "page" : ext === "md" ? "document" : null;
  // Muchos modelos no ponen nombre: el título de la página sirve para reconocerla.
  const title = kind === "page" ? text.match(/<title>([^<]+)/i)?.[1]?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) : "";
  return { name: given ?? (title ? `${title}.${ext}` : undefined) ?? `${kind ? { page: "pagina", drawing: "dibujo", document: "documento" }[kind] : "archivo"}-${position + 1}.${ext}`, lang, text, kind, named: !!given };
}
/** Archivo guardado, para mostrarlo igual que uno del chat. */
export const fromFile = (f: { id: string; name: string; content: string; format?: string }): Creation => ({ ...describe(f.format === SLIDES ? SLIDES : `x ${f.name}`, f.content, 0), name: f.name, named: true, href: `/api/files/${f.id}` });
/** Archivos de una respuesta, en el mismo orden en que se dibujan. */
export function extract(content: string): Creation[] {
  const found: Creation[] = [];
  marked.walkTokens(marked.lexer(content, { gfm: true }), (t) => { if (t.type === "code") found.push(describe(t.lang, t.text, found.length)); });
  return found;
}
/** Para la biblioteca: descarta fragmentos sueltos, como una fórmula o un comando. */
export const isFile = (c: Creation) => c.named || !!c.kind || (!!EXT[c.lang] && c.text.split("\n").length >= 5);
