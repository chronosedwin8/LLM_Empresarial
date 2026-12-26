import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { buildApp } from "../src/app.ts";
import { hashPassword } from "../src/auth.ts";
import { loadConfig } from "../src/config.ts";
import { SimulatedAdapter } from "../src/gateway/adapters.ts";
import type { ProviderAdapter } from "../src/gateway/types.ts";

export const PASSWORD = "clave-de-prueba-123";
const hash = await hashPassword(PASSWORD);

export const makeApp = (adapter: ProviderAdapter = new SimulatedAdapter(0), mode = "simulated", env: Record<string, string> = {}) =>
  buildApp(loadConfig({ DATABASE_URL: process.env.TEST_DATABASE_URL, APP_ORIGIN: "http://localhost:5173", INFERENCE_MODE: mode, FILES_DIR: join(tmpdir(), "aiw-test-files"), MAX_OUTPUT_TOKENS: "1000", BRAND_DIR: "", ...env }),
    { adapterFor: () => adapter, logger: false });
export type App = Awaited<ReturnType<typeof makeApp>>;

export async function makeTenant(roles: string[] = ["admin"]) {
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  await db.connect();
  try {
    const tenantId = (await db.query("insert into tenants (name) values ('Prueba') returning id")).rows[0].id as string;
    const users: { id: string; email: string }[] = [];
    for (const role of roles) {
      const email = `${randomUUID()}@prueba.local`;
      await db.query("select set_config('app.tenant_id',$1,false), set_config('app.secret',$2,false)", [tenantId, email]);
      const id = (await db.query("insert into users (email,name,password_hash) values ($1,$2,$3) returning id", [email, role, hash])).rows[0].id;
      await db.query("insert into memberships (tenant_id,user_id,role) values ($1,$2,$3)", [tenantId, id, role]);
      users.push({ id, email });
    }
    await db.query("insert into tenant_models (tenant_id,model_id,enabled,is_default) values ($1,'nova-2-lite',true,true)", [tenantId]);
    return { tenantId, users };
  } finally { await db.end(); }
}

export async function client(app: App, email: string) {
  const login = await app.inject({ method: "POST", url: "/api/login", payload: { email, password: PASSWORD } });
  if (login.statusCode !== 200) throw new Error(login.body);
  const cookies = { aiw_session: login.cookies[0]!.value };
  return async (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) => {
    const r = await app.inject({ method, url: `/api${url}`, cookies, ...(payload && { payload }) });
    return { status: r.statusCode, body: r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body };
  };
}
export const msg = (content?: string, extra: object = {}) => ({ content, modelId: "nova-2-lite", idempotencyKey: randomUUID(), ...extra });
