// Agrega las plantillas y los asistentes iniciales a cada organización. No modifica los que ya existen.
import pg from "pg";
import { addStarter } from "../src/starter.ts";

const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await db.connect();
await db.query("begin");
for (const { id } of (await db.query("select tenant_ids() as id")).rows) {
  await db.query("select set_config('app.tenant_id',$1,true)", [id]);
  const user = (await db.query("select user_id from memberships where tenant_id=$1 and role='root'", [id])).rows[0]?.user_id;
  if (!user) { console.log("Una organización no tiene Root: se omite"); continue; }
  await db.query("select set_config('app.user_id',$1,true)", [user]);
  console.log(`${await addStarter(db, id, user)} elementos agregados`);
}
await db.query("commit");
await db.end();
