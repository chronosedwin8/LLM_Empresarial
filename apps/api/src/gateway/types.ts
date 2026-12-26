export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
/** Contenido binario que se carga justo antes de enviarlo. */
export interface ChatFile { kind: "image" | "pdf"; format: string; tokens: number; load: () => Promise<Uint8Array> }
export interface ToolSpec { name: string; description: string; schema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; input: Record<string, unknown> }
export interface ToolResult { id: string; text: string; error?: boolean }
export interface ChatMessage {
  role: "user" | "assistant"; content: string; files?: ChatFile[];
  /** Respuesta del modelo que pidió herramientas, tal como la entregó el proveedor: hay que devolvérsela intacta. */ raw?: unknown;
  results?: ToolResult[];
}
export type ImageFormat = "png" | "jpeg" | "gif" | "webp";
export const ASPECTS = ["1:1", "4:3", "3:4", "16:9", "9:16"] as const;
/** Error cuyo mensaje se puede mostrar tal cual a la persona. */
export class UserError extends Error { override name = "UserError"; }
export const LEVELS = ["off", "low", "medium", "high"] as const;
export type Level = (typeof LEVELS)[number];
/** `style` indica cómo pide cada proveedor el razonamiento; `min` es su nivel más bajo. */
export interface Reasoning { style: string; level: Level; min: Level }
export interface Capabilities { image_input?: boolean; pdf_input?: boolean; /** Crea imágenes en lugar de conversar. */ image_output?: boolean; /** Razona siempre, sin ajuste. */ reasoning?: boolean; reasoning_style?: string; reasoning_levels?: Level[]; reasoning_default?: Level; /** Mínimo de tokens iniciales que el proveedor puede recordar unos minutos a menor precio. */ prompt_cache?: number }
export const reasoningFor = (c: Capabilities, level = c.reasoning_default): Reasoning | undefined =>
  c.reasoning_style && level ? { style: c.reasoning_style, level, min: c.reasoning_levels![0]! } : undefined;
/** Lo que un modelo razona también cuenta como salida: necesita más margen para llegar a escribir la respuesta. */
export const outputMargin = (c: Capabilities, r?: Reasoning) => (r ? { off: 1, low: 2, medium: 3, high: 4 }[r.level] : c.reasoning ? 4 : 1);
export interface ChatRequest {
  providerModelId: string;
  system: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  reasoning?: Reasoning;
  /** Solo se envía si el modelo no está razonando: varios proveedores no admiten ambas cosas. */
  temperature?: number;
  /** Marca lo anterior al último mensaje para que el proveedor lo reutilice en el siguiente. */
  cache?: boolean;
  tools?: ToolSpec[];
  /** Proporción de la imagen que se pide. */
  aspect?: string;
  signal: AbortSignal;
}
export type StreamEvent = { type: "delta"; text: string } | { type: "usage"; usage: Usage } | { type: "truncated" } | { type: "tools"; calls: ToolCall[]; raw: unknown } | { type: "image"; bytes: Uint8Array };
export interface ProviderAdapter { stream(req: ChatRequest): AsyncIterable<StreamEvent> }

export interface PriceTier {
  effective_from: Date; min_input_tokens: number;
  input_nano: number; output_nano: number; cache_read_nano: number; cache_write_nano: number;
}
/** Nivel según el precio de salida, que suele dominar el costo de una respuesta. */
export const costLevel = (outputNano?: number | null) =>
  outputNano == null ? null : outputNano <= 1000 ? "bajo" : outputNano <= 3500 ? "medio" : outputNano <= 15000 ? "alto" : "muy alto";
/** Costo expresado en consultas de referencia, con dos decimales; lo mínimo que se muestra es 0,01. */
export const toQueries = (nano: number, queryNano: number) => (nano > 0 ? Math.max(0.01, Math.round((nano / queryNano) * 100) / 100) : 0);
/** Estimación conservadora: 1 token cada 3 caracteres. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/** El tramo depende de la entrada total y se aplica a toda la solicitud. Resultado en nano-USD. */
export function costNano(tiers: PriceTier[], u: Usage): number {
  const total = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  const t = tiers.filter((x) => x.min_input_tokens <= total).sort((a, b) => b.min_input_tokens - a.min_input_tokens)[0];
  if (!t) throw new Error("Modelo sin precio");
  return u.inputTokens * t.input_nano + u.outputTokens * t.output_nano + u.cacheReadTokens * t.cache_read_nano + u.cacheWriteTokens * t.cache_write_nano;
}
/** Costo máximo posible: guardar en caché puede costar más que enviar normalmente. */
export const ceilingNano = (tiers: PriceTier[], input: number, outputTokens: number, cache = false) =>
  Math.max(costNano(tiers, { inputTokens: input, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 }), cache ? costNano(tiers, { inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: input }) : 0);
/** Mayor salida, hasta `wanted`, cuyo costo cabe en `nano` junto con la entrada. */
export function fitOutput(tiers: PriceTier[], inputTokens: number, wanted: number, nano: number) {
  const cost = (outputTokens: number) => costNano(tiers, { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 });
  return Math.min(wanted, Math.floor((nano - cost(0)) / Math.max(1, cost(1) - cost(0))));
}
