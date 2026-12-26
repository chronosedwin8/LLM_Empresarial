// Convierte una cuenta en Root. Los datos llegan por variables de entorno para no dejarlos en el código ni en el historial:
// ROOT_FROM=correo-actual ROOT_EMAIL=correo-nuevo ROOT_NAME="Nombre" ROOT_PASSWORD=... pnpm root:set
import pg from "pg";
import { hashPassword } from "../src/auth.ts";
import { password } from "../src/routes/auth.ts";

const { ROOT_FROM, ROOT_EMAIL, ROOT_NAME, ROOT_PASSWORD } = process.env;
if (!ROOT_FROM || !ROOT_EMAIL || !ROOT_PASSWORD) throw new Error("Faltan ROOT_FROM, ROOT_EMAIL o ROOT_PASSWORD");
const from = ROOT_FROM.toLowerCase(), email = ROOT_EMAIL.toLowerCase(), hash = await hashPassword(password.parse(ROOT_PASSWORD));
const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await db.connect();
try {
  await db.query("begin");
  await db.query("select set_config('app.secret',$1,true)", [from]);
  const user = (await db.query("select id from users where email=$1", [from])).rows[0];
  if (!user) throw new Error("No existe esa cuenta");
  await db.query("select set_config('app.user_id',$1,true)", [user.id]);
  const member = (await db.query("select tenant_id from memberships where user_id=$1 order by created_at limit 1", [user.id])).rows[0];
  await db.query("select set_config('app.tenant_id',$1,true)", [member.tenant_id]);
  await db.query("update memberships set role='admin' where tenant_id=$1 and role='root' and user_id<>$2", [member.tenant_id, user.id]);
  await db.query("update memberships set role='root', disabled_at=null where tenant_id=$1 and user_id=$2", [member.tenant_id, user.id]);
  const done = await db.query("update users set email=$2, password_hash=$3, name=coalesce($4,name) where id=$1", [user.id, email, hash, ROOT_NAME || null]);
  if (done.rowCount !== 1) throw new Error("No se actualizó la cuenta");
  await db.query("delete from sessions where user_id=$1", [user.id]);
  await db.query("insert into audit_logs (tenant_id,user_id,action) values ($1,$2,'root.set')", [member.tenant_id, user.id]);
  await db.query("commit");
  console.log("Root configurado");
} catch (e) { await db.query("rollback"); throw e; } finally { await db.end(); }
