import pg from "pg";
/** Envejece un archivo para probar su vencimiento. */
export async function age(tenantId: string, userId: string, id: string, months: number) {
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  try {
    await db.query("select set_config('app.tenant_id',$1,false), set_config('app.user_id',$2,false)", [tenantId, userId]);
    await db.query("update attachments set created_at = now() - make_interval(months => $2, days => 1) where id=$1", [id, months]);
  } finally { await db.end(); }
}
