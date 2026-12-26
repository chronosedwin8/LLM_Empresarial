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
  /** Búsqueda en internet con Amazon Bedrock AgentCore. En EC2 basta el rol de la instancia; las claves propias son para otros equipos. */
  WEB_SEARCH: z.enum(["on", "off"]).default("off").transform((v) => v === "on"),
  WEB_SEARCH_REGION: z.string().trim().default(""),
  WEB_SEARCH_ACCESS_KEY_ID: z.string().trim().default(""),
  WEB_SEARCH_SECRET_ACCESS_KEY: z.string().trim().default(""),
  MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(8192),
  FILES_DIR: z.string().default(fileURLToPath(new URL("../../../data/files", import.meta.url))),
  /** Identidad de la organización (scripts/import-brand.ts). Sin esa carpeta se usa un estilo neutro. */
  BRAND_DIR: z.string().default(fileURLToPath(new URL("../../../data/marca", import.meta.url))),
  /** Con S3_BUCKET los archivos se guardan en S3; sin él, en FILES_DIR. En EC2 bastan el bucket y el rol de la instancia. */
  S3_BUCKET: z.string().trim().default(""),
  S3_REGION: z.string().trim().default(""),
  S3_ACCESS_KEY_ID: z.string().trim().default(""),
  S3_SECRET_ACCESS_KEY: z.string().trim().default(""),
  /** Solo para un servicio compatible con S3 o para pruebas. */
  S3_ENDPOINT: z.string().trim().default(""),
  WEB_DIST: z.string().optional(),
});
export type Config = z.infer<typeof schema>;
export const loadConfig = (env: Record<string, string | undefined> = process.env): Config => schema.parse(env);
