// Copia a S3 los originales del disco local, con la misma clave. No borra los locales. Uso: pnpm files:to-s3
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { loadConfig } from "../src/config.ts";
import { createStore, LocalStore } from "../src/files/store.ts";

const config = loadConfig(), store = createStore(config);
if (store instanceof LocalStore) throw new Error("Falta S3_BUCKET en .env");
const files = (await readdir(config.FILES_DIR, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
for (const f of files) {
  const path = join(f.parentPath, f.name);
  await store.put(relative(config.FILES_DIR, path).split(sep).join("/"), await readFile(path));
}
console.log(`${files.length} archivo(s) copiados a ${config.S3_BUCKET}.`);
