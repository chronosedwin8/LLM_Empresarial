import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";

const dir = new URL("../migrations/", import.meta.url);

export async function migrate(ownerUrl: string) {
  const db = new pg.Client({ connectionString: ownerUrl });
  await db.connect();
  try {
    await db.query("select pg_advisory_lock(7281)");
    await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())");
    const done = new Set((await db.query("select name from schema_migrations")).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      await db.query("begin");
      try {
        await db.query(await readFile(new URL(name, dir), "utf8"));
        await db.query("insert into schema_migrations (name) values ($1)", [name]);
        await db.query("commit");
      } catch (e) {
        await db.query("rollback");
        throw e;
      }
      console.log("Migración aplicada:", name);
    }
    await syncCatalog(db);
  } finally {
    await db.end();
  }
}

async function syncCatalog(db: pg.Client) {
  for (const m of JSON.parse(await readFile(new URL("catalog.json", dir), "utf8"))) {
    await db.query(
      `insert into models (id, provider, adapter, provider_model_id, display_name, description, context_window, max_output_tokens, capabilities, notes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (id) do update set provider_model_id=excluded.provider_model_id, display_name=excluded.display_name,
         description=excluded.description, context_window=excluded.context_window, max_output_tokens=excluded.max_output_tokens,
         capabilities=excluded.capabilities, notes=excluded.notes`,
      [m.id, m.provider, m.adapter, m.provider_model_id, m.display_name, m.description, m.context_window, m.max_output_tokens, m.capabilities, m.notes],
    );
    // Los precios publicados no se modifican: un cambio exige otra fecha de vigencia.
    for (const p of m.prices)
      await db.query(
        `insert into model_prices (model_id, effective_from, min_input_tokens, input_nano, output_nano, cache_read_nano, cache_write_nano, source)
         values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
        [m.id, p.effective_from, p.min_input_tokens, p.input_nano, p.output_nano, p.cache_read_nano, p.cache_write_nano, p.source],
      );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await migrate(process.env.DATABASE_OWNER_URL!);
