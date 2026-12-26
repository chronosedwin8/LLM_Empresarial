import { fileURLToPath } from "node:url";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string(),
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default("127.0.0.1"),
  APP_ORIGIN: z.url().default("http://localhost:5173"),
  // "live" es lo único que permite llamadas facturables a AWS.
  INFERENCE_MODE: z.enum(["simulated", "live"]).default("simulated"),
  AWS_REGION: z.string().default("us-east-2"),
  /** Solo para crear imágenes con Google. */
  GEMINI_API_KEY: z.string().trim().optional(),
  MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(8192),
  FILES_DIR: z.string().default(fileURLToPath(new URL("../../../data/files", import.meta.url))),
  WEB_DIST: z.string().optional(),
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: Record<string, string | undefined> = process.env): Config => schema.parse(env);
