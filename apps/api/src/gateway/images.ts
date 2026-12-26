import { crc32, deflateSync } from "node:zlib";
import { estimateTokens, UserError, type ChatRequest, type ImageFormat, type ProviderAdapter, type StreamEvent, type Usage } from "./types.ts";

/** Formato real según los primeros bytes. */
export function imageFormat(b: Uint8Array): ImageFormat | undefined {
  const s = Buffer.from(b.buffer, b.byteOffset, Math.min(b.length, 16)).toString("latin1");
  if (s.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (s.startsWith("\xff\xd8\xff")) return "jpeg";
  if (/^GIF8[79]a/.test(s)) return "gif";
  if (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") return "webp";
}

const DONE = "Imagen creada.";
/** Tokens que factura Google por una imagen de 1K. */
export const IMAGE_TOKENS = 1120;
/** Texto y razonamiento cuestan USD 1,50 por millón frente a los 30 de la imagen: se expresan en tokens de imagen. */
const TEXT_RATIO = 1.5 / 30;

interface Interaction {
  status?: string;
  steps?: { type: string; content?: { type: string; text?: string; data?: string }[] }[];
  errors?: { code?: string; message?: string }[];
  usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number; output_tokens_by_modality?: { modality: string; tokens: number }[] };
}
const BLOCKED = /safety|prohibited|blocklist|spii|recitation|content_blocked|image_other/i;
const refused = () => new UserError("Google no permitió crear esta imagen. Cambia la descripción e inténtalo de nuevo.");

export function googleError(status: number, code = "") {
  if (BLOCKED.test(code)) return refused();
  if (status === 401 || /authentication|unauthenticated|api_key/i.test(code)) return new UserError("La clave de Google no es válida o venció. Avisa al administrador.");
  if (status === 402 || /payment|failed_precondition/i.test(code)) return new UserError("La cuenta de Google no tiene facturación activa o saldo. Avisa al administrador.");
  if (status === 403) return new UserError("La cuenta de Google no tiene permiso para crear imágenes. Avisa al administrador.");
  if (status === 404) return new UserError("Google ya no ofrece este modelo de imágenes. Avisa al administrador.");
  if (status === 429) return new UserError("Se alcanzó el límite de uso de Google. Inténtalo más tarde.");
  if (status >= 500) return new UserError("El servicio de imágenes de Google no está disponible. Inténtalo de nuevo en un momento.");
  return new UserError("Google no aceptó la solicitud. Cambia la descripción o los archivos.");
}

export class GoogleImageAdapter implements ProviderAdapter {
  #key: string | undefined;
  #fetch: typeof fetch;
  constructor(key: string | undefined, fetcher: typeof fetch = fetch) { this.#key = key; this.#fetch = fetcher; }
  async *stream({ messages, providerModelId, aspect, signal }: ChatRequest): AsyncIterable<StreamEvent> {
    if (!this.#key) throw new UserError("Falta la clave de Google para crear imágenes. Avisa al administrador.");
    const last = messages.at(-1)!;
    const images = await Promise.all((last.files ?? []).map(async (f) => ({ type: "image", mime_type: `image/${f.format}`, data: Buffer.from(await f.load()).toString("base64") })));
    const res = await this.#fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-goog-api-key": this.#key },
      body: JSON.stringify({
        model: providerModelId,
        input: [...images, { type: "text", text: last.content }],
        response_format: { type: "image", mime_type: "image/png", ...(aspect && { aspect_ratio: aspect }) },
        generation_config: { thinking_level: "minimal" },
        store: false, // Google no conserva la solicitud ni la imagen para consultarlas después.
      }),
    });
    const body = (await res.json().catch(() => ({}))) as Interaction & { error?: { code?: string | number; status?: string; message?: string } };
    if (!res.ok) throw googleError(res.status, `${body.error?.code ?? ""} ${body.error?.status ?? ""} ${/api key/i.test(body.error?.message ?? "") ? "api_key" : ""}`);
    const parts = (body.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []);
    const found = parts.filter((p) => p.type === "image" && p.data);
    const usage = this.#usage(body.usage, found.length, last.content);
    if (usage) yield { type: "usage", usage };
    if (!found.length) {
      if (body.errors?.some((e) => BLOCKED.test(e.code ?? ""))) throw refused();
      throw new UserError("Google no devolvió ninguna imagen. Describe con más detalle lo que quieres ver.");
    }
    for (const p of found) yield { type: "image", bytes: Buffer.from(p.data!, "base64") };
    yield { type: "delta", text: parts.map((p) => p.text ?? "").join("").trim() || DONE };
  }
  #usage(u: Interaction["usage"], images: number, prompt: string): Usage | undefined {
    if (!u && !images) return;
    const image = u?.output_tokens_by_modality?.find((m) => m.modality.toLowerCase() === "image")?.tokens ?? images * IMAGE_TOKENS;
    const text = Math.max(0, (u?.total_output_tokens ?? image) - image) + (u?.total_thought_tokens ?? 0);
    return { inputTokens: u?.total_input_tokens ?? estimateTokens(prompt), outputTokens: image + Math.ceil(text * TEXT_RATIO), cacheReadTokens: 0, cacheWriteTokens: 0 };
  }
}

/** Degradado PNG hecho en el servidor. No usa la red. */
export function samplePng(width: number, height: number): Buffer {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0, i = 0; y < height; y++) {
    i++;
    for (let x = 0; x < width; x++) { rows[i++] = 15 + (x / width) * 90; rows[i++] = 92 + (y / height) * 110; rows[i++] = 110 + (x / width) * 90; }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
export class SimulatedImageAdapter implements ProviderAdapter {
  async *stream({ messages, aspect = "1:1" }: ChatRequest): AsyncIterable<StreamEvent> {
    const last = messages.at(-1)!, [w, h] = aspect.split(":").map(Number) as [number, number], scale = 640 / Math.max(w, h);
    const files = await Promise.all((last.files ?? []).map((f) => f.load()));
    if (last.content.includes("[[bloqueada]]")) throw refused();
    yield { type: "usage", usage: { inputTokens: estimateTokens(last.content) + files.length * 1000, outputTokens: IMAGE_TOKENS, cacheReadTokens: 0, cacheWriteTokens: 0 } };
    yield { type: "image", bytes: samplePng(Math.round(w * scale), Math.round(h * scale)) };
    yield { type: "delta", text: "Imagen simulada. No se llamó a ningún proveedor." };
  }
}
