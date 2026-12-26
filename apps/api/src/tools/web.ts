import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import type { Config } from "../config.ts";
import { extractPage } from "../files/files.ts";

export interface Found { title: string; url: string; text: string; date?: string }
export interface Page { url: string; title: string; text: string; links: { text: string; url: string }[] }
export interface Web { /** Ausente si no hay buscador configurado: los enlaces se pueden leer igual. */ search?: (query: string, since?: string) => Promise<Found[]>; read: (url: string, signal: AbortSignal) => Promise<Page>; /** TRM oficial de Colombia vigente en una fecha. */ trm?: (date: string, signal: AbortSignal) => Promise<Trm | undefined>; /** Precio de cada búsqueda, en nano-USD. */ searchNano: number }
export interface Trm { value: number; from: string; to: string }
export const TRM_PAGE = "https://www.datos.gov.co/d/32sa-8pi3";
/** Publicada por la Superintendencia Financiera en los datos abiertos del Gobierno. La fecha llega ya validada. */
export async function officialTrm(date: string, signal: AbortSignal, get: typeof fetch = fetch): Promise<Trm | undefined> {
  const url = new URL("https://www.datos.gov.co/resource/32sa-8pi3.json");
  url.searchParams.set("$where", `vigenciadesde <= '${date}' and vigenciahasta >= '${date}'`); url.searchParams.set("$limit", "1");
  const r = await get(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  if (!r.ok) throw new Error(`TRM: ${r.status}`);
  const row = ((await r.json()) as Record<string, string>[])[0];
  if (!row) return;
  const value = Number(row.valor);
  if (!(value > 0) || !row.vigenciadesde || !row.vigenciahasta) throw new Error("TRM: respuesta inesperada");
  return { value, from: row.vigenciadesde.slice(0, 10), to: row.vigenciahasta.slice(0, 10) };
}
/** Aviso de un sitio que no admite lectura automática. Se respeta: se usa otra fuente. */
export const isWall = (p: Page) => p.text.length < 3000 && /block page|access denied|acceso denegado|attention required|just a moment|captcha|are (?:you )?(?:a )?(?:human|robot)|no eres un robot|unusual traffic|enable javascript and cookies/i.test(`${p.title} ${p.text}`);
/** Quita variantes de un mismo sitio para que lleguen fuentes distintas. */
export function variety(found: Found[], query: string, max = 8) {
  if (/\bsite:/i.test(query)) return found.slice(0, max);
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } }, used = new Map<string, number>();
  return found.filter((f) => { const h = host(f.url), n = used.get(h) ?? 0; used.set(h, n + 1); return n < 2; }).slice(0, max);
}
/** Mensaje pensado para que lo lea el modelo y pueda seguir. */
export class WebError extends Error { override name = "WebError"; }

/* --- Direcciones --- */
// Un servidor que abre enlaces ajenos no debe alcanzar la red interna ni las credenciales de la instancia (169.254.169.254).
const blocked = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(a, n, "ipv4");
const publicV6 = new BlockList(); publicV6.addSubnet("2000::", 3, "ipv6");
for (const [a, n] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) blocked.addSubnet(a, n, "ipv6");
export function isPublic(ip: string) {
  const kind = isIP(ip);
  if (kind === 4) return !blocked.check(ip, "ipv4");
  // En IPv6 solo pasa lo global; quedan fuera las que envuelven una IPv4 (::ffff:, 64:ff9b::, 6to4).
  return kind === 6 && publicV6.check(ip, "ipv6") && !blocked.check(ip, "ipv6");
}
type Resolve = (host: string, done: (err: Error | null, found: { address: string; family: number }[]) => void) => void;
const system: Resolve = (host, done) => dnsLookup(host, { all: true }, done as never);

const URLS = /https?:\/\/[^\s<>"'`|\\^{}]+/gi, BARE = /(?<![\w@./-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s<>"'`|\\^{}]*)?/gi;
const trim = (u: string) => { let x = u.replace(/[.,;:!?*_]+$/, ""); while (/[)\]]$/.test(x) && (x.match(/[)\]]/g)!.length > (x.match(/[([]/g)?.length ?? 0))) x = x.slice(0, -1).replace(/[.,;:!?*_]+$/, ""); return x; };
/** Dos formas de escribir la misma dirección dan la misma clave. */
export function urlKey(raw: string) {
  try { const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`); return /^https?:$/.test(u.protocol) ? `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}` : undefined; } catch { return undefined; }
}
export function urlsIn(text: string) {
  return [...text.matchAll(URLS), ...text.matchAll(BARE)].map((m) => trim(m[0]));
}
/**
 * Solo se abren enlaces que la persona escribió o que salieron de una búsqueda o de una página. Si el modelo pudiera armar
 * direcciones, una página maliciosa lo convencería de enviar datos de la conversación dentro de una.
 */
export class Allowed {
  #keys = new Set<string>();
  add(...urls: string[]) { for (const u of urls) { const k = urlKey(u); if (k) this.#keys.add(k); } }
  addFrom(text: string) { this.add(...urlsIn(text)); }
  has(url: string) { const k = urlKey(url); return !!k && this.#keys.has(k); }
}

/* --- Lectura --- */
const MAX_BYTES = 6 * 1024 * 1024, MAX_REDIRECTS = 5, TIMEOUT_MS = 20_000;
interface Raw { url: string; type: string; body: Buffer }
function once(target: URL, signal: AbortSignal, resolve: Resolve, allowLocal: boolean): Promise<{ location?: string; raw?: Raw }> {
  return new Promise((ok, no) => {
    const fail = (m: string) => no(new WebError(m)), literal = target.hostname.replace(/^\[|\]$/g, "");
    if (!/^https?:$/.test(target.protocol) || target.username || target.password || (target.port && !allowLocal)) return fail("Esa dirección no se puede abrir.");
    if (isIP(literal) && !isPublic(literal) && !allowLocal) return fail("Esa dirección no es pública.");
    const req = (target.protocol === "https:" ? https : http).get(target, {
      signal, agent: false,
      // La conexión usa exactamente la dirección comprobada: no hay una segunda consulta que pueda cambiarla.
      lookup: (host, options, done: any) => resolve(host, (err, found) => {
        if (err) return done(err);
        if (!found.length || (!allowLocal && found.some((f) => !isPublic(f.address)))) return done(new WebError("Esa dirección no es pública."));
        return options.all ? done(null, found) : done(null, found[0]!.address, found[0]!.family);
      }),
      headers: { "user-agent": "Mozilla/5.0 (compatible; WebReader/1.0)", accept: "text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5", "accept-language": "es,en;q=0.7", "accept-encoding": "gzip, deflate, br" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) { res.destroy(); return ok({ location: res.headers.location }); }
      if (status >= 400) { res.destroy(); return fail(status === 401 || status === 403 ? `El sitio no permitió leer la página (${status}): puede exigir iniciar sesión o bloquear lecturas automáticas.` : status === 404 ? "La página no existe (404)." : `El sitio respondió con el error ${status}.`); }
      const parts: Buffer[] = []; let size = 0;
      res.on("data", (d: Buffer) => { size += d.length; if (size > MAX_BYTES) { res.destroy(); fail("La página es demasiado grande."); } else parts.push(d); });
      res.on("error", no);
      res.on("end", () => {
        try {
          const body = Buffer.concat(parts), limit = { maxOutputLength: MAX_BYTES * 3 }, how = res.headers["content-encoding"];
          ok({ raw: { url: target.href, type: String(res.headers["content-type"] ?? "").toLowerCase(), body: how === "gzip" ? gunzipSync(body, limit) : how === "br" ? brotliDecompressSync(body, limit) : how === "deflate" ? inflateSync(body, limit) : body } });
        } catch { fail("No se pudo descomprimir la página."); }
      });
    });
    req.on("error", no);
  });
}
/** `allowLocal` existe solo para las pruebas. */
export async function readPage(url: string, outer: AbortSignal, resolve: Resolve = system, allowLocal = false): Promise<Page> {
  const signal = AbortSignal.any([outer, AbortSignal.timeout(TIMEOUT_MS)]);
  try {
    let target = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const { location, raw } = await once(target, signal, resolve, allowLocal);
      if (location) { target = new URL(location, target); continue; }
      return await toPage(raw!);
    }
    throw new WebError("El enlace redirige demasiadas veces.");
  } catch (err) {
    if (outer.aborted || err instanceof WebError) throw err;
    if (signal.aborted) throw new WebError("La página tardó demasiado en responder.");
    const code = (err as { code?: string }).code ?? "";
    throw new WebError(/ENOTFOUND|EAI_AGAIN/.test(code) ? "No existe ese sitio o no se pudo encontrar." : /CERT|SSL|TLS|SELF_SIGNED/.test(code) ? "El certificado de seguridad del sitio no es válido." : "No se pudo abrir la página.");
  }
}
async function toPage({ url, type, body }: Raw): Promise<Page> {
  const pdf = body.subarray(0, 5).toString("latin1") === "%PDF-";
  if (!pdf && !/text\/|html|json|xml/.test(type) && type) throw new WebError("El enlace no lleva a una página de texto ni a un PDF. Pide que descarguen el archivo y lo adjunten.");
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
  let text = "";
  if (!pdf) { try { text = new TextDecoder(charset).decode(body); } catch { text = body.toString("utf8"); } }
  const html = !pdf && (/html/.test(type) || /^\s*<(?:!doctype html|html)/i.test(text));
  if (!pdf && !html) return { url, title: "", text: text.trim(), links: [] };
  const page = await extractPage(pdf ? body : Buffer.from(text, "utf8"), pdf ? "pdf" : "page").catch(() => { throw new WebError("No se pudo leer el contenido del enlace."); });
  const clean = { url, title: page.title ?? "", text: page.text.trim(), links: (page.links ?? []).flatMap((l) => { try { const u = new URL(l.url, url); return /^https?:$/.test(u.protocol) ? [{ text: l.text, url: u.href.replace(/#.*$/, "") }] : []; } catch { return []; } }) };
  if (clean.text.length < 80) throw new WebError(pdf ? "El PDF está escaneado y no tiene texto." : "La página casi no tiene texto: puede que cargue su contenido con JavaScript o que pida iniciar sesión.");
  return clean;
}

/* --- Búsqueda --- */
const SEARCH_NANO = 7_000_000; // USD 7 por 1.000. AWS regala las primeras 5.000 del mes; se cuentan igual, por prudencia.
export function createWeb(config: Config): Web {
  if (config.INFERENCE_MODE !== "live")
    return {
      searchNano: SEARCH_NANO,
      search: async (query) => [{ title: "Resultado simulado", url: "https://ejemplo.com/noticia", text: `Texto simulado sobre ${query}.`, date: "2026-12-01" }],
      trm: async (date) => ({ value: 4000, from: date, to: date }),
      read: async (url) => ({ url, title: "Página simulada", text: `Contenido simulado de ${url}. No se usó la red.`, links: [] }),
    };
  const web: Web = { searchNano: SEARCH_NANO, read: (url, signal) => readPage(url, signal), trm: officialTrm };
  if (config.WEB_SEARCH) {
    let client: Promise<{ send: (query: string, since?: string) => Promise<Found[]> }> | undefined;
    const open = async () => {
      const { BedrockAgentCoreClient, InvokeWebSearchCommand } = await import("@aws-sdk/client-bedrock-agentcore");
      const own = config.WEB_SEARCH_ACCESS_KEY_ID && { credentials: { accessKeyId: config.WEB_SEARCH_ACCESS_KEY_ID, secretAccessKey: config.WEB_SEARCH_SECRET_ACCESS_KEY } };
      const aws = new BedrockAgentCoreClient({ region: config.WEB_SEARCH_REGION || config.AWS_REGION, maxAttempts: 3, ...own });
      return { send: async (searchQuery: string, since?: string) => {
        const r = await aws.send(new InvokeWebSearchCommand({ webSearchId: "web-search.v1", searchQuery, maxResults: 20, ...(since && { filters: { publishedDateFilter: { publishedAfter: new Date(since) } } }) }), { abortSignal: AbortSignal.timeout(20_000) });
        return (r.results ?? []).flatMap((x) => (x.url && x.text ? [{ title: x.title ?? x.url, url: x.url, text: x.text, ...(x.publishedAt && { date: new Date(x.publishedAt).toISOString().slice(0, 10) }) }] : []));
      } };
    };
    web.search = async (query, since) => variety(await (await (client ??= open())).send(query, since), query);
  }
  return web;
}
