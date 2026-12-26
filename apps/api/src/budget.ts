import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { PriceTier, Usage } from "./gateway/types.ts";

export interface BudgetStatus { id: string; scope: string; scope_id: string; period: string; limit_nano: number; spent_nano: number }

/** Presupuestos aplicables con lo gastado y reservado en su periodo. */
export async function budgetStatus(db: Db, simulated: boolean, only?: { tenantId: string; userId: string; departmentId: string | null }): Promise<BudgetStatus[]> {
  const { rows } = await db.query(
    `select b.id, b.scope, b.scope_id, b.period, b.limit_nano,
       coalesce((select sum(case l.status when 'reserved' then l.reserved_nano else l.cost_nano end) from usage_ledger l
         where l.tenant_id = b.tenant_id and l.simulated = $1 and l.status <> 'released'
           and l.created_at >= date_trunc(b.period, now(), t.timezone)
           and (b.scope = 'tenant' or (b.scope = 'user' and l.user_id = b.scope_id)
                or (b.scope = 'department' and l.department_id = b.scope_id))), 0)::bigint as spent_nano
     from budgets b join tenants t on t.id = b.tenant_id
     where $2::uuid is null or b.scope_id in ($2, $3, $4) order by b.scope, b.period`,
    [simulated, only?.tenantId ?? null, only?.userId ?? null, only?.departmentId ?? null],
  );
  return rows;
}

export interface Reservation {
  tenantId: string; userId: string; departmentId: string | null; conversationId: string; messageId: string;
  idempotencyKey: string; modelId: string; prices: PriceTier[]; simulated: boolean; amountNano: number;
  /** Un resumen automático cuesta, pero no cuenta como consulta de la persona. */
  purpose?: "chat" | "summary";
}

/** Serializa las reservas de la organización con lockTenant; debe ir en la misma transacción. */
export const lockTenant = (db: Db, tenantId: string) =>
  db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [tenantId]);

const scopes: Record<string, string> = { tenant: "la organización", department: "tu departamento", user: "tu usuario" };

/** `held` es lo que esta misma respuesta ya tiene reservado, e incluido en lo gastado. */
async function check(db: Db, r: { tenantId: string; userId: string; departmentId: string | null; simulated: boolean }, amount: number, held = 0) {
  const max = (await db.query("select max_request_nano from tenants where id=$1", [r.tenantId])).rows[0].max_request_nano;
  if (held + amount > max) throw new HttpError(402, "request_limit", "La solicitud supera el costo máximo permitido por mensaje.");
  for (const b of await budgetStatus(db, r.simulated, r))
    if (b.spent_nano + amount > b.limit_nano)
      throw new HttpError(402, "budget_exceeded", `Se alcanzó el presupuesto ${b.period === "day" ? "diario" : "mensual"} de ${scopes[b.scope]}.`);
}

export async function reserve(db: Db, r: Reservation): Promise<string> {
  await check(db, r, r.amountNano);
  const { rows } = await db.query(
    `insert into usage_ledger (tenant_id,user_id,department_id,conversation_id,message_id,idempotency_key,model_id,price_effective_from,simulated,reserved_nano,purpose)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [r.tenantId, r.userId, r.departmentId, r.conversationId, r.messageId, r.idempotencyKey, r.modelId, r.prices[0]!.effective_from, r.simulated, r.amountNano, r.purpose ?? "chat"],
  );
  return rows[0].id;
}

/** Ajusta una reserva abierta para continuar una respuesta larga: lo ya gastado más el tramo siguiente, con los mismos topes. */
export async function extend(db: Db, id: string, totalNano: number) {
  const l = (await db.query("select * from usage_ledger where id=$1 and status='reserved'", [id])).rows[0];
  if (!l) throw new Error("La reserva ya no está abierta");
  await lockTenant(db, l.tenant_id);
  await check(db, { tenantId: l.tenant_id, userId: l.user_id, departmentId: l.department_id, simulated: l.simulated }, totalNano - l.reserved_nano, l.reserved_nano);
  await db.query("update usage_ledger set reserved_nano = $2 where id=$1", [id, totalNano]);
}

/** Idempotente: solo concilia una reserva abierta. */
export async function settle(db: Db, id: string, s: { status: "settled" | "released"; usage: Usage; costNano: number; estimated: boolean; durationMs: number | null }) {
  const res = await db.query(
    `update usage_ledger set status=$2, input_tokens=$3, output_tokens=$4, cache_read_tokens=$5, cache_write_tokens=$6,
       cost_nano=$7, estimated=$8, duration_ms=$9, settled_at=now() where id=$1 and status='reserved'`,
    [id, s.status, s.usage.inputTokens, s.usage.outputTokens, s.usage.cacheReadTokens, s.usage.cacheWriteTokens, s.costNano, s.estimated, s.durationMs],
  );
  return res.rowCount === 1;
}
