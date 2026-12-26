export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  } catch { throw new ApiError(0, "network", "No hay conexión con el servidor."); }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && data?.error?.code === "unauthenticated") window.dispatchEvent(new Event("aiw:logout"));
    throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "El servidor no respondió correctamente.");
  }
  return data;
}
export interface FileInfo { id: string; name: string; kind: "text" | "image" | "pdf"; format: string; size_bytes: number; pages: number | null; tokens: number; deleted?: boolean }
export interface LibraryFile extends FileInfo { origin: "upload" | "generated"; created_at: string; snippet: string; own: boolean; owner: string; shared: boolean; conversation_id: string | null; conversation: string | null; expires_at: string | null }
/** Archivos elegidos en la biblioteca que esperan al próximo mensaje del chat. */
export const carried: { files: FileInfo[] } = { files: [] };
export const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB`);
export const upload = (file: File) => uploadTo<FileInfo>("/files", file);
export async function uploadTo<T = any>(path: string, file: File): Promise<T> {
  if (file.size > 20 * 1024 * 1024) throw new ApiError(413, "too_large", "El archivo supera el máximo de 20 MB.");
  let res: Response;
  try { res = await fetch(`/api${path}?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file }); }
  catch { throw new ApiError(0, "network", "No hay conexión con el servidor."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "No se pudo subir el archivo.");
  return data;
}
/** Los importes viajan en nano-USD. */
export function usd(nano: number) {
  const v = nano / 1e9;
  const digits = v === 0 || v >= 1 ? 2 : v >= 0.01 ? 4 : 6;
  return `USD ${v.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}
export interface ModelInfo { id: string; display_name: string; description: string; cost_level: string | null; capabilities: { image_input?: boolean; pdf_input?: boolean; image_output?: boolean; reasoning?: boolean; reasoning_levels?: Level[]; reasoning_default?: Level } }
export type Level = "off" | "low" | "medium" | "high";
export const levelName: Record<Level, string> = { off: "apagado", low: "bajo", medium: "medio", high: "alto" };
export const modelReasons = (m: ModelInfo) => (m.capabilities.reasoning ? " Siempre razona antes de responder." : m.capabilities.reasoning_levels ? " Razonamiento ajustable." : "")
export const modelReads = (m: ModelInfo) => (m.capabilities.image_output ? "Crea imágenes y modifica las adjuntas" : m.capabilities.pdf_input ? "Lee archivos, imágenes y PDF escaneados" : m.capabilities.image_input ? "Lee archivos e imágenes" : "Lee archivos, no imágenes");
export const modelCost = (level: string | null, word = "Costo") => (level ? `${word} ${level}` : `${word} sin verificar`);
/** Consultas de referencia. */
export const queries = (n: number) => (n === 0 ? "0" : n < 0.1 ? "menos de 0,1" : n.toLocaleString("es-CO", { maximumFractionDigits: n < 100 ? 1 : 0 }));
export const int = (n: number) => n.toLocaleString("es-CO");
export const date = (s: string) => new Date(s).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" });
