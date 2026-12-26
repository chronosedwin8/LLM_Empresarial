import type { Ctx } from "./app.ts";

/*
 * Solo Root conoce importes. Los administradores usan las mismas rutas, pero en consultas: cada campo `*_nano` les llega
 * expresado en milmillonésimas de consulta, y lo que envían (`*Nano`) se convierte de vuelta. Se aplica en un solo lugar
 * para que una ruta nueva no pueda mostrar dólares por descuido.
 */
const UNIT = 1e9;
/** Con tokens y tarifas públicas se podría deducir el costo. */
const HIDDEN = new Set(["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "provider_model_id"]);

export function moneyOut<T>(ctx: Ctx, value: T): T {
  if (ctx.role === "root") return value;
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object" || v instanceof Date) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (HIDDEN.has(k) || /Nano$/.test(k)) continue;
      if (k === "prices") out.prices = Array.isArray(x) && x.length ? [] : null; // solo se informa si tiene precio verificado
      else if (k === "query_nano") out[k] = UNIT;
      else if (k.endsWith("_nano")) out[k] = x == null ? x : Math.round((Number(x) / ctx.queryNano) * UNIT);
      else out[k] = walk(x);
    }
    return out;
  };
  return walk(value);
}
export function moneyIn(ctx: Ctx, body: unknown) {
  if (ctx.role === "root" || !body || typeof body !== "object") return;
  const b = body as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) if (k.endsWith("Nano") && typeof v === "number") b[k] = Math.round((v * ctx.queryNano) / UNIT);
}
