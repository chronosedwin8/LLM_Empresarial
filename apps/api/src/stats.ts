import type { Db } from "./db.ts";

export interface StatsQuery { tenantId: string; from: string; to: string; simulated: boolean; queryNano: number; /** null = toda la organización. */ departments: string[] | null; user?: string; model?: string }
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Todas las cifras de un periodo. La usan la pantalla de estadísticas y el reporte. */
export async function gatherStats(db: Db, q: StatsQuery) {
  const days = daysBetween(q.from, q.to);
  // Los días se cortan en la zona horaria de la organización. $3 desplaza el rango para comparar con el periodo anterior.
  const args = (shift = 0) => [q.from, q.to, shift, q.simulated, q.departments, q.user ?? null, q.model ?? null];
  const from = `from usage_ledger l join tenants t on t.id=l.tenant_id`;
  const where = `where l.created_at >= ($1::date - $3::int)::timestamp at time zone t.timezone
    and l.created_at < ($2::date - $3::int + 1)::timestamp at time zone t.timezone
    and l.simulated=$4 and l.status <> 'reserved'
    and ($5::uuid[] is null or l.department_id = any($5)) and ($6::uuid is null or l.user_id=$6) and ($7::text is null or l.model_id=$7)`;
  const ok = "filter (where l.status='settled' and l.purpose='chat')"; // los resúmenes suman costo, no consultas
  const sums = `count(*) ${ok}::int as requests, coalesce(sum(l.cost_nano),0)::bigint as cost_nano,
    coalesce(sum(l.input_tokens + l.cache_read_tokens + l.cache_write_tokens),0)::bigint as input_tokens, coalesce(sum(l.output_tokens),0)::bigint as output_tokens,
    count(distinct l.user_id) ${ok}::int as people, count(*) filter (where l.status='released' and l.purpose='chat')::int as failed,
    (percentile_cont(0.5) within group (order by l.duration_ms) ${ok})::int as duration_ms`;
  const local = "(l.created_at at time zone t.timezone)";
  const rows = async (sql: string, a: unknown[] = args()) => (await db.query(sql, a)).rows;
  const [total] = await rows(`select ${sums} ${from} ${where}`);
  const [previous] = await rows(`select ${sums} ${from} ${where}`, args(days));
  const byDay = await rows(
    `select to_char(d, 'YYYY-MM-DD') as day, coalesce(x.requests,0) as requests, coalesce(x.cost_nano,0)::bigint as cost_nano, coalesce(x.people,0) as people
     from generate_series($1::date, $2::date, interval '1 day') d
     left join (select ${local}::date as day, ${sums} ${from} ${where} group by 1) x on x.day=d::date order by d`);
  const byHour = await rows(
    `select h as hour, coalesce(x.requests,0) as requests, coalesce(x.cost_nano,0)::bigint as cost_nano from generate_series(0,23) h
     left join (select extract(hour from ${local})::int as hour, ${sums} ${from} ${where} group by 1) x on x.hour=h order by h`);
  const byDepartment = await rows(
    `select x.*, coalesce(d.name,'Sin departamento') as label, (select count(*)::int from department_members m where m.department_id=x.id) as members
     from (select l.department_id as id, ${sums} ${from} ${where} group by 1) x left join departments d on d.id=x.id order by x.cost_nano desc, label`);
  const byUser = await rows(
    `select x.*, coalesce(u.name,'Usuario eliminado') as label, u.email,
       (select string_agg(d.name, ', ' order by d.name) from department_members m join departments d on d.id=m.department_id where m.user_id=x.id) as departments
     from (select l.user_id as id, count(distinct ${local}::date) ${ok}::int as active_days, max(l.created_at) ${ok} as last_at, ${sums} ${from} ${where} group by 1) x
     left join users u on u.id=x.id order by x.cost_nano desc, label`);
  const byModel = await rows(
    `select x.*, m.display_name as label from (select l.model_id as id, ${sums} ${from} ${where} group by 1) x join models m on m.id=x.id order by x.cost_nano desc, label`);
  const byDepartmentUser = await rows(
    `select x.*, coalesce(u.name,'Usuario eliminado') as label from (select l.department_id, l.user_id as id, count(distinct ${local}::date) ${ok}::int as active_days, max(l.created_at) ${ok} as last_at, ${sums} ${from} ${where} group by 1,2) x
     left join users u on u.id=x.id order by x.cost_nano desc, label`);
  const byDepartmentBefore = await rows(`select l.department_id as id, ${sums} ${from} ${where} group by 1`, args(days));
  const byDepartmentModel = await rows(`select l.department_id as department_id, m.display_name as label, ${sums} ${from} join models m on m.id=l.model_id ${where} group by 1,2 order by requests desc, label`);
  const byWeekday = await rows(
    `select w as weekday, coalesce(x.requests,0) as requests, coalesce(x.cost_nano,0)::bigint as cost_nano from generate_series(1,7) w
     left join (select extract(isodow from ${local})::int as w2, ${sums} ${from} ${where} group by 1) x on x.w2=w order by w`);
  /** También los departamentos sin ningún uso, que no aparecen en los consumos. */
  const departments = await rows(
    `select d.id, d.name as label, (select count(*)::int from department_members m join memberships b on b.user_id=m.user_id and b.tenant_id=d.tenant_id where m.department_id=d.id and b.disabled_at is null) as members
     from departments d where $1::uuid[] is null or d.id = any($1) order by d.name`, [q.departments]);
  const members = await rows(
    `select u.id, u.name as label, u.email,
       (select string_agg(d.name, ', ' order by d.name) from department_members m join departments d on d.id=m.department_id where m.user_id=u.id) as departments
     from memberships b join users u on u.id=b.user_id
     where b.tenant_id=$1 and b.disabled_at is null and ($2::uuid is null or u.id=$2)
       and ($3::uuid[] is null or exists (select 1 from department_members m where m.user_id=u.id and m.department_id = any($3))) order by u.name`, [q.tenantId, q.user ?? null, q.departments]);
  // El mes en curso no depende de los filtros: se compara con el tope de toda la organización.
  const [month] = await rows(
    `select coalesce(sum(l.cost_nano),0)::bigint as cost_nano, extract(epoch from now() - date_trunc('month', now(), t.timezone)) / 86400 as elapsed_days,
       extract(day from date_trunc('month', now() at time zone t.timezone) + interval '1 month - 1 day')::int as month_days,
       (select limit_nano from budgets b where b.scope='tenant' and b.period='month') as limit_nano
     from tenants t left join usage_ledger l on l.tenant_id=t.id and l.simulated=$2 and l.status='settled' and l.created_at >= date_trunc('month', now(), t.timezone)
     where t.id=$1 group by t.id`, [q.tenantId, q.simulated]);
  const used = new Set(byUser.filter((u) => u.requests).map((u) => u.id));
  return { departments, byDepartmentUser, byDepartmentBefore, byDepartmentModel, byWeekday, simulated: q.simulated, query_nano: q.queryNano, days, total, previous, byDay, byHour, byDepartment, byUser, byModel, members: members.length, idle: members.filter((m) => !used.has(m.id)), month: { ...month, elapsed_days: Number(month.elapsed_days) } };
}
export type Stats = Awaited<ReturnType<typeof gatherStats>>;
