import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { HttpError } from "../errors.ts";
import { daysBetween, gatherStats } from "../stats.ts";

const day = z.iso.date();
export const period = z.object({ from: day, to: day });
const query = period.extend({ department: z.uuid().optional(), user: z.uuid().optional(), model: z.string().max(100).optional() });
export function checkPeriod(q: { from: string; to: string }) {
  const days = daysBetween(q.from, q.to);
  if (days < 1 || days > 366) throw new HttpError(400, "invalid", "Elige un periodo de entre 1 y 366 días.");
}

/** Estadísticas de toda la organización. Se registra bajo /admin: solo la alcanza el administrador. */
export function statsRoutes(app: FastifyInstance, s: Services) {
  app.get("/stats", (req) => {
    const q = query.parse(req.query);
    checkPeriod(q);
    return s.tx(req, (db) => gatherStats(db, { ...q, tenantId: req.ctx.tenantId, simulated: s.simulated, queryNano: req.ctx.queryNano, departments: q.department ? [q.department] : null }));
  });
}
