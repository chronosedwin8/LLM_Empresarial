import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Config } from "../config.ts";

/** Originales de los archivos. La base de datos guarda la clave de cada uno. */
export interface FileStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
}

/** organizaciones/{organización}/usuarios/{persona}/{adjuntos|generados}/{año}/{mes}/{archivo}.{extensión} */
export function fileKey(f: { tenantId: string; userId: string; id: string; format: string; origin: "upload" | "generated"; at?: Date }) {
  const at = (f.at ?? new Date()).toISOString();
  return `organizaciones/${f.tenantId}/usuarios/${f.userId}/${f.origin === "upload" ? "adjuntos" : "generados"}/${at.slice(0, 4)}/${at.slice(5, 7)}/${f.id}.${f.format.replace(/[^a-z0-9]/gi, "") || "bin"}`;
}

export class LocalStore implements FileStore {
  root: string;
  constructor(root: string) { this.root = root; }
  #path(key: string) {
    const path = normalize(join(this.root, key));
    if (!path.startsWith(normalize(this.root) + sep)) throw new Error("Clave de archivo no válida");
    return path;
  }
  async put(key: string, bytes: Uint8Array) { const p = this.#path(key); await mkdir(dirname(p), { recursive: true }); await writeFile(p, bytes, { flag: "wx" }); }
  get(key: string): Promise<Uint8Array> { return readFile(this.#path(key)); }
  async delete(key: string) { await rm(this.#path(key), { force: true }); }
}

export class S3Store implements FileStore {
  #client: S3Client;
  #bucket: string;
  constructor(bucket: string, client: S3Client) { this.#bucket = bucket; this.#client = client; }
  async put(key: string, bytes: Uint8Array) { await this.#client.send(new PutObjectCommand({ Bucket: this.#bucket, Key: key, Body: bytes, ContentLength: bytes.length })); }
  async get(key: string) { return (await this.#client.send(new GetObjectCommand({ Bucket: this.#bucket, Key: key }))).Body!.transformToByteArray(); }
  async delete(key: string) { await this.#client.send(new DeleteObjectCommand({ Bucket: this.#bucket, Key: key })); }
}

/** Con S3_BUCKET usa S3; sin claves propias, el SDK toma el rol de la instancia EC2. Sin bucket, el disco local. */
export function createStore(c: Config): FileStore {
  if (!c.S3_BUCKET) return new LocalStore(c.FILES_DIR);
  return new S3Store(c.S3_BUCKET, new S3Client({
    region: c.S3_REGION || c.AWS_REGION,
    ...(c.S3_ENDPOINT && { endpoint: c.S3_ENDPOINT, forcePathStyle: true }),
    ...(c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY && { credentials: { accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY } }),
  }));
}
