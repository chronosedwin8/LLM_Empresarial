import pg from "pg";

pg.types.setTypeParser(pg.types.builtins.INT8, Number); // nano-USD: exacto hasta USD 9 millones

export type Db = pg.PoolClient;
export interface Scope { tenantId?: string; userId?: string; secret?: string }

export const createPool = (url: string, max = 10) => new pg.Pool({ connectionString: url, max });

/** Transacción con contexto RLS. set_config(..., true) lo descarta al terminar, así no pasa a otro usuario del pool. */
export async function withScope<T>(pool: pg.Pool, scope: Scope, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  let broken: Error | undefined;
  try {
    await db.query("begin");
    await db.query(
      "select set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true), set_config('app.secret',$3,true)",
      [scope.tenantId ?? "", scope.userId ?? "", scope.secret ?? ""],
    );
    const result = await fn(db);
    await db.query("commit");
    return result;
  } catch (e) {
    await db.query("rollback").catch((r) => { broken = r; });
    throw e;
  } finally {
    db.release(broken);
  }
}

export const audit = (db: Db, ctx: Scope, action: string, target?: string, detail: object = {}) =>
  db.query("insert into audit_logs (tenant_id,user_id,action,target,detail) values ($1,$2,$3,$4,$5)",
    [ctx.tenantId, ctx.userId, action, target, detail]);
