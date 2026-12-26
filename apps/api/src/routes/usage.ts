import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { budgetStatus } from "../budget.ts";
import { moneyOut } from "../money.ts";
import { toQueries } from "../gateway/types.ts";

/** Miembro: lo propio. Responsable: sus departamentos. Administrador: todo, en consultas. Root: también importes y tokens. */
export function usageRoutes(app: FastifyInstance, s: Services) {
  app.get("/usage", (req) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const { role, userId, tenantId, departmentIds } = req.ctx;
    const all = role === "admin" || role === "root";
    const args = [days, s.simulated, all ? "admin" : role, userId, departmentIds];
    const where = `l.created_at > now() - make_interval(days => $1) and l.simulated = $2 and l.status <> 'released'
      and ($3 = 'admin' or l.user_id = $4 or ($3 = 'manager' and l.department_id = any($5::uuid[])))`;
    const sums = `count(*) filter (where l.purpose='chat')::int as requests, coalesce(sum(l.cost_nano),0)::bigint as cost_nano,
      coalesce(sum(l.input_tokens + l.cache_read_tokens + l.cache_write_tokens),0)::bigint as input_tokens, coalesce(sum(l.output_tokens),0)::bigint as output_tokens`;
    return s.tx(req, async (db) => {
      const group = async (label: string, join = "") =>
        (await db.query(`select ${label} as label, ${sums} from usage_ledger l ${join} where ${where} group by 1 order by cost_nano desc`, args)).rows;
      const full = {
        simulated: s.simulated,
        total: (await db.query(`select ${sums} from usage_ledger l where ${where}`, args)).rows[0],
        byModel: await group("m.display_name", "join models m on m.id=l.model_id"),
        byUser: await group("coalesce(u.name,'Usuario eliminado')", "left join users u on u.id=l.user_id"),
        byDepartment: await group("coalesce(d.name,'Sin departamento')", "left join departments d on d.id=l.department_id"),
        budgets: await budgetStatus(db, s.simulated, all ? undefined : { tenantId, userId, departmentId: departmentIds[0] ?? null }),
      };
      if (all) return moneyOut(req.ctx, full);
      const q = (nano: number) => toQueries(nano, req.ctx.queryNano);
      const row = (r: { label?: string; requests: number; cost_nano: number }) => ({ label: r.label, requests: r.requests, queries: q(r.cost_nano) });
      return {
        simulated: full.simulated, total: row(full.total), byModel: full.byModel.map(row), byUser: full.byUser.map(row), byDepartment: full.byDepartment.map(row),
        budgets: full.budgets.map((b) => ({ id: b.id, scope: b.scope, period: b.period, spent_queries: q(b.spent_nano), limit_queries: q(b.limit_nano) })),
      };
    });
  });
}
