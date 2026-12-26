import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const params = { N: 2 ** 15, r: 8, p: 3, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, params, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt)).toString("hex")}`;
}
const dummy = `${"00".repeat(16)}:${"00".repeat(32)}`;
/** Sin usuario deriva igualmente la clave, para no revelar por tiempo qué correos existen. */
export async function verifyPassword(password: string, stored: string | undefined) {
  const [salt, key] = (stored ?? dummy).split(":") as [string, string];
  const same = timingSafeEqual(await derive(password, Buffer.from(salt, "hex")), Buffer.from(key, "hex"));
  return same && stored !== undefined;
}
export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Límite de intentos en memoria: suficiente con una sola instancia. */
export class AttemptLimiter {
  #hits = new Map<string, { n: number; reset: number }>();
  max: number;
  windowMs: number;
  constructor(max = 8, windowMs = 15 * 60_000) { this.max = max; this.windowMs = windowMs; }
  blocked(key: string) {
    const h = this.#hits.get(key);
    return !!h && h.reset > Date.now() && h.n >= this.max;
  }
  fail(key: string) {
    const now = Date.now();
    if (this.#hits.size > 10_000) for (const [k, v] of this.#hits) if (v.reset <= now) this.#hits.delete(k);
    const h = this.#hits.get(key);
    if (h && h.reset > now) h.n++;
    else this.#hits.set(key, { n: 1, reset: now + this.windowMs });
  }
  clear(key: string) { this.#hits.delete(key); }
}
