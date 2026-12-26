import DOMPurify from "dompurify";
import { marked, Renderer } from "marked";

import { describe, extract, fromFile, isFile, type Creation } from "../../api/src/files/creations";
export { extract, fromFile, isFile, type Creation };

const NAMES: Record<string, string> = { html: "Página web", svg: "Dibujo", md: "Documento", docx: "Word", xlsx: "Excel", pptx: "PowerPoint", pdf: "PDF", png: "Imagen PNG", jpeg: "Imagen JPG", jpg: "Imagen JPG", webp: "Imagen WEBP", gif: "Imagen GIF", py: "Python", js: "JavaScript", ts: "TypeScript", css: "Estilos CSS", sql: "SQL", csv: "Datos CSV", json: "JSON", sh: "Script", ps1: "PowerShell", bas: "Macro VBA", txt: "Texto" };

export const formatLabel = (ext: string) => NAMES[ext] ?? ext.toUpperCase();
export const kindLabel = (c: Creation) => formatLabel(c.name.split(".").pop()!.toLowerCase());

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
