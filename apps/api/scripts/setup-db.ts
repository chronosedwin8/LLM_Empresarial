// Crea roles y bases propias (idempotente), migra y crea la organización inicial.
import pg from "pg";
import { migrate } from "./migrate.ts";
import { hashPassword } from "../src/auth.ts";
import { addStarter } from "../src/starter.ts";

const env = (k: string) => process.env[k] ?? fail(k);
function fail(k: string): never { throw new Error(`Falta ${k} en .env`); }

const admin = new pg.Client({ connectionString: env("PG_ADMIN_URL") });
await admin.connect();
const owner = new URL(env("DATABASE_OWNER_URL"));
const app = new URL(env("DATABASE_URL"));
for (const u of [owner, app]) {
  const exists = (await admin.query("select 1 from pg_roles where rolname=$1", [u.username])).rowCount;
  await admin.query(
    `${exists ? "alter" : "create"} role ${pg.escapeIdentifier(u.username)} login nosuperuser nobypassrls nocreatedb nocreaterole password ${pg.escapeLiteral(u.password)}`,
  );
}
for (const url of [owner, new URL(env("TEST_DATABASE_OWNER_URL"))]) {
  const name = url.pathname.slice(1);
  if (!(await admin.query("select 1 from pg_database where datname=$1", [name])).rowCount)
    await admin.query(`create database ${pg.escapeIdentifier(name)} owner ${pg.escapeIdentifier(owner.username)}`);
  await admin.query(`revoke all on database ${pg.escapeIdentifier(name)} from public`);
  await admin.query(`grant connect on database ${pg.escapeIdentifier(name)} to ${pg.escapeIdentifier(app.username)}`);
  await migrate(url.href);
}
await admin.end();

const db = new pg.Client({ connectionString: owner.href });
await db.connect();
await db.query("begin");
if (!(await db.query("select 1 from tenants")).rowCount) {
  const email = env("ADMIN_EMAIL").toLowerCase();
  const tenant = (await db.query("insert into tenants (name) values ($1) returning id", [env("ORG_NAME")])).rows[0].id;
  await db.query("select set_config('app.tenant_id',$1,true), set_config('app.secret',$2,true)", [tenant, email]);
  const user = (await db.query("insert into users (email,name,password_hash) values ($1,'Administrador',$2) returning id", [email, await hashPassword(env("ADMIN_PASSWORD"))])).rows[0].id;
  await db.query("insert into memberships (tenant_id,user_id,role) values ($1,$2,'root')", [tenant, user]);
  await db.query("insert into tenant_models (tenant_id,model_id,enabled,is_default) values ($1,'nova-2-lite',true,true)", [tenant]);
  await db.query("insert into budgets (tenant_id,scope,scope_id,period,limit_nano) values ($1,'tenant',$1,'month',$2)", [tenant, 20_000_000_000]);
  await db.query("select set_config('app.user_id',$1,true)", [user]);
  await addStarter(db, tenant, user);
  console.log("Organización creada. Root:", email);
}
await db.query("commit");
await db.end();
