import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Source } from "./calc-child.ts";

export interface CalcResult { text: string; rows: number; more: boolean; /** Valores de columnas con datos personales que aparecen en el resultado. */ sensitive: [value: string, kind: string][] }
const LOAD_MS = 60_000, QUERY_MS = 20_000;
/** Cada proceso puede usar varios cientos de MB: los demás esperan su turno. */
const MAX_PROCESSES = 3;
let active = 0;
const queue: (() => void)[] = [];
const enter = async () => { if (active >= MAX_PROCESSES) await new Promise<void>((ok) => queue.push(ok)); else active++; };
const leave = () => { const next = queue.shift(); if (next) next(); else active--; };

/** Tablas de una respuesta, cargadas una sola vez en un proceso aislado. */
export class Calculator {
  #child?: ChildProcess;
  #ready?: Promise<{ schema: string; tables: string[] }>;
  #next = 0; #closed = false; #entered = false;
  #waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; timer: NodeJS.Timeout }>();
  #sources: () => Promise<Source[]>;
  #limit: number;
  constructor(sources: () => Promise<Source[]>, limit = QUERY_MS) { this.#sources = sources; this.#limit = limit; }

  #send<T>(m: object, ms: number): Promise<T> {
    return new Promise((ok, no) => {
      const id = ++this.#next;
      const timer = setTimeout(() => { this.#stop(new Error("La consulta tardó demasiado. Simplifícala: evita cruces de tablas sin condición.")); }, ms);
      this.#waiting.set(id, { ok, no, timer });
      this.#child!.send({ id, ...m }, (err) => { if (err) this.#stop(err); });
    });
  }
  #stop(err: Error) {
    this.#child?.kill("SIGKILL"); this.#child = undefined; this.#ready = undefined;
    for (const w of this.#waiting.values()) { clearTimeout(w.timer); w.no(err); }
    this.#waiting.clear();
    if (this.#entered) { this.#entered = false; leave(); }
  }
  start() {
    return (this.#ready ??= (async () => {
      const files = await this.#sources();
      await enter();
      if (this.#closed) { leave(); throw new Error("Cancelado"); }
      this.#entered = true;
      const child = fork(fileURLToPath(new URL("./calc-child.ts", import.meta.url)), [], {
        // Sin claves ni conexión a la base en su entorno; tampoco puede escribir archivos ni crear procesos.
        env: { SystemRoot: process.env.SystemRoot }, serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: ["--max-old-space-size=1024", "--permission", "--allow-fs-read=*", "--no-warnings"] });
      this.#child = child;
      child.on("message", (m: { id: number; ok?: unknown; error?: string }) => {
        const w = this.#waiting.get(m.id);
        if (!w) return;
        this.#waiting.delete(m.id); clearTimeout(w.timer);
        if (m.error !== undefined) w.no(new Error(m.error)); else w.ok(m.ok);
      });
      const gone = () => { if (this.#child === child) this.#stop(new Error("No hubo memoria suficiente para esa operación.")); };
      child.on("exit", gone); child.on("error", gone);
      return this.#send<{ schema: string; tables: string[] }>({ files }, LOAD_MS);
    })());
  }
  async query(sql: string) { await this.start(); return this.#send<CalcResult>({ sql }, this.#limit); }
  close() { this.#closed = true; this.#stop(new Error("Cancelado")); }
}
