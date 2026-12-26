import DOMPurify from "dompurify";
import { marked, Renderer } from "marked";

export interface Creation { name: string; lang: string; text: string; /** null = solo código y descarga. */ kind: "page" | "drawing" | "document" | null; named: boolean }
const EXT: Record<string, string> = { python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", jsx: "jsx", tsx: "tsx", vue: "vue", html: "html", css: "css", svg: "svg", sql: "sql", json: "json", xml: "xml", yaml: "yaml", yml: "yml", csv: "csv", markdown: "md", md: "md", java: "java", c: "c", cpp: "cpp", "c++": "cpp", csharp: "cs", cs: "cs", "c#": "cs", php: "php", ruby: "rb", go: "go", rust: "rs", kotlin: "kt", swift: "swift", r: "r", bash: "sh", sh: "sh", shell: "sh", powershell: "ps1", ps1: "ps1", batch: "bat", bat: "bat", vba: "bas", vb: "vb", ini: "ini", toml: "toml" };
const NAMES: Record<string, string> = { html: "Página web", svg: "Dibujo", md: "Documento", py: "Python", js: "JavaScript", ts: "TypeScript", css: "Estilos CSS", sql: "SQL", csv: "Datos CSV", json: "JSON", sh: "Script", ps1: "PowerShell", bas: "Macro VBA", txt: "Texto" };

function describe(info: string | undefined, text: string, position: number): Creation {
  const [first = "", ...rest] = (info ?? "").trim().split(/\s+/);
  const lang = first.toLowerCase();
  const given = rest.join(" ").match(/[\p{L}\d_-]+(?:\.[\w-]+)+/u)?.[0];
  const svg = lang === "svg" || (["", "xml", "html"].includes(lang) && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text));
  const ext = svg ? "svg" : given?.split(".").pop()?.toLowerCase() ?? EXT[lang] ?? "txt";
  const kind = ext === "svg" ? "drawing" : ext === "html" || ext === "htm" ? "page" : ext === "md" ? "document" : null;
  // Muchos modelos no ponen nombre: el título de la página sirve para reconocerla.
  const title = kind === "page" ? text.match(/<title>([^<]+)/i)?.[1]?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) : "";
  return { name: given ?? (title ? `${title}.${ext}` : undefined) ?? `${kind ? { page: "pagina", drawing: "dibujo", document: "documento" }[kind] : "archivo"}-${position + 1}.${ext}`, lang, text, kind, named: !!given };
}
export const kindLabel = (c: Creation) => { const ext = c.name.split(".").pop()!.toLowerCase(); return NAMES[ext] ?? ext.toUpperCase(); };

/** Archivos de una respuesta, en el mismo orden en que se dibujan. */
export function extract(content: string): Creation[] {
  const found: Creation[] = [];
  marked.walkTokens(marked.lexer(content, { gfm: true }), (t) => { if (t.type === "code") found.push(describe(t.lang, t.text, found.length)); });
  return found;
}
/** Para la galería: descarta fragmentos sueltos, como una fórmula o un comando. */
export const isFile = (c: Creation) => c.named || !!c.kind || (!!EXT[c.lang] && c.text.split("\n").length >= 5);

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clean = (html: string) => DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "img", "video", "audio"], FORBID_ATTR: ["style"] });
export function toHtml(content: string, tools: boolean): string {
  let n = 0;
  const renderer = new Renderer();
  renderer.code = ({ text, lang }) => {
    const i = n++, c = describe(lang, text, i), code = `<pre><code>${escape(text)}\n</code></pre>`;
    if (!tools) return code;
    const button = (act: string, label: string) => `<button type="button" class="link" data-file="${i}" data-act="${act}" aria-label="${label} ${escape(c.name)}">${label}</button>`;
    return `<div class="file"><div class="file-bar"><span>${escape(c.named || c.kind ? c.name : kindLabel(c))}</span>${c.kind ? button("view", "Ver") : ""}${button("copy", "Copiar")}${button("download", "Descargar")}</div>${code}</div>`;
  };
  return clean(marked.parse(content, { async: false, gfm: true, renderer }));
}

export function save(name: string, text: string) {
  // Excel necesita la marca BOM para reconocer las tildes.
  const url = URL.createObjectURL(new Blob([/\.csv$/i.test(name) ? "\uFEFF" : "", text], { type: "application/octet-stream" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** La vista previa corre aislada: sin sesión, sin acceso a la aplicación y sin peticiones de datos. */
const POLICY = ["default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://cdn.tailwindcss.com",
  "style-src 'unsafe-inline' https:", "font-src data: https:", "img-src data: blob: https:", "media-src data: blob: https:", "form-action 'none'"].join("; ");
export function frame(c: Creation, siblings: Creation[]): string {
  const local = (url: string) => !/^(https?:)?\/\/|^data:/i.test(url);
  const find = (url: string, ext: string) => { const base = url.split(/[?#]/)[0]!.split("/").pop(); const same = siblings.filter((x) => x.name.endsWith(`.${ext}`)); return (same.find((x) => x.name === base) ?? (same.length === 1 ? same[0] : undefined))?.text; };
  const body = c.text.replace(/^\s*<!doctype[^>]*>/i, "")
    .replace(/<link\b[^>]*href=["']([^"']+\.css[^"']*)["'][^>]*>/gi, (all, url) => { const css = local(url) && find(url, "css"); return css ? `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>` : all; })
    .replace(/<script\b([^>]*)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (all, a, url, b) => { const js = local(url) && find(url, "js"); return js ? `<script${a}${b}>${js.replace(/<\/script/gi, "<\\/script")}</` + "script>" : all; });
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">${c.kind === "drawing" ? `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100vh}</style>` : ""}${body}`;
}
