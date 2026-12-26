<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { api, date, int, queries, usd } from "../api";
import { count, useMoney } from "../money";
import { save } from "../creations";
import Columns from "../components/Columns.vue";
import ReportDialog from "../components/ReportDialog.vue";

const { dollars, root, show: amount } = useMoney();
type Measure = "cost" | "requests" | "queries";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const now = new Date(), y = now.getFullYear(), m = now.getMonth();
const ago = (n: number) => iso(new Date(y, m, now.getDate() - n + 1));
const today = iso(now);
const presets: Record<string, [string, string, string]> = {
  "7": ["Últimos 7 días", ago(7), today], "30": ["Últimos 30 días", ago(30), today], "90": ["Últimos 90 días", ago(90), today],
  month: ["Este mes", iso(new Date(y, m, 1)), today], last: ["Mes anterior", iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
  year: ["Últimos 12 meses", ago(365), today], custom: ["Personalizado", "", ""],
};
const preset = ref("30"), from = ref(ago(30)), to = ref(today);
const department = ref(""), user = ref(""), model = ref(""), measure = ref<Measure>(dollars.value ? "cost" : "queries");
watch(dollars, (on) => { measure.value = on ? "cost" : "queries"; });
const options = ref<{ departments: any[]; users: any[]; models: any[] }>({ departments: [], users: [], models: [] });
const reporting = ref(false);
const data = ref<any>(), error = ref(""), loading = ref(false);
watch(preset, (p) => { if (p !== "custom") [, from.value, to.value] = presets[p]!; });
let turn = 0;
async function load() {
  if (!from.value || !to.value) return;
  const t = ++turn; loading.value = true;
  const q = new URLSearchParams({ from: from.value, to: to.value });
  for (const [k, v] of [["department", department.value], ["user", user.value], ["model", model.value]] as const) if (v) q.set(k, v);
  try { const d = await api("GET", `/admin/stats?${q}`); if (t === turn) { data.value = d; error.value = ""; } }
  catch (e) { if (t === turn) error.value = (e as Error).message; }
  if (t === turn) loading.value = false;
}
watch([from, to, department, user, model], load, { immediate: true });
onMounted(async () => {
  try {
    const [d, u, mo] = await Promise.all([api("GET", "/admin/departments"), api("GET", "/admin/users"), api("GET", "/admin/models")]);
    options.value = { departments: d, users: u.users, models: mo.filter((x: any) => x.enabled || x.tested_at) };
  } catch (e) { error.value = (e as Error).message; }
});

const asQueries = (nano: number) => nano / data.value.query_nano;
const value = (r: any) => (measure.value === "cost" ? r.cost_nano : measure.value === "requests" ? r.requests : asQueries(r.cost_nano));
const show = (v: number) => (measure.value === "cost" ? usd(v) : measure.value === "requests" ? v.toLocaleString("es-CO", { maximumFractionDigits: 1 }) : count(v));
const names = computed(() => ({ ...(dollars.value && { cost: "Costo" }), requests: "Respuestas", queries: "Consultas" }) as Record<Measure, string>);
const per = (r: any) => (r.requests ? amount(Math.round(r.cost_nano / r.requests)) : "");
const seconds = (ms: number | null) => (ms == null ? "" : `${(ms / 1000).toLocaleString("es-CO", { maximumFractionDigits: 1 })} s`);
const dayName = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString("es-CO", o);
const weekly = computed(() => data.value.days > 92);
const series = computed(() => {
  const step = weekly.value ? 7 : 1, out = [];
  for (let i = 0; i < data.value.byDay.length; i += step) {
    const part = data.value.byDay.slice(i, i + step), d = part[0].day;
    out.push({ label: `${weekly.value ? "Semana desde el " : ""}${dayName(d, { weekday: weekly.value ? undefined : "long", day: "numeric", month: "long", year: "numeric" })}`, short: dayName(d, { day: "numeric", month: "short" }), value: part.reduce((n: number, r: any) => n + value(r), 0) });
  }
  return out;
});
const hours = computed(() => data.value.byHour.map((r: any) => ({ label: `${r.hour}:00 a ${r.hour}:59`, short: `${r.hour}:00`, value: value(r) })));
function change(now: number, before: number) {
  if (!before) return now ? "sin uso en el periodo anterior" : "";
  const p = Math.round((now / before - 1) * 100);
  return p ? `${p > 0 ? "+" : "−"}${Math.abs(p).toLocaleString("es-CO")} % frente al periodo anterior` : "igual que el periodo anterior";
}
const tiles = computed(() => {
  const { total: t, previous: p, members } = data.value;
  return [...(dollars.value ? [["Costo", usd(t.cost_nano), change(t.cost_nano, p.cost_nano)]] : []), ["Respuestas", int(t.requests), change(t.requests, p.requests)],
    ["Consultas", queries(asQueries(t.cost_nano)), !t.requests ? "" : dollars.value ? `${per(t)} por respuesta` : change(t.cost_nano, p.cost_nano)], ["Personas activas", `${int(t.people)} de ${int(members)}`, `${int(p.people)} en el periodo anterior`]];
});
const month = computed(() => {
  const x = data.value.month, projected = x.elapsed_days >= 1 ? (x.cost_nano / x.elapsed_days) * x.month_days : null;
  return { ...x, projected, over: projected !== null && x.limit_nano !== null && projected > x.limit_nano };
});
const sorted = (rows: any[]) => [...rows].sort((a, b) => value(b) - value(a));
const max = (rows: any[]) => Math.max(...rows.map(value), 0) || 1;

const tables = computed(() => {
  const n = (v: number) => int(v), base = (r: any) => [n(r.requests), queries(asQueries(r.cost_nano)), ...(dollars.value ? [usd(r.cost_nano)] : [])], cost = dollars.value ? ["Costo"] : [], tokens = root ? ["Tokens de entrada", "Tokens de salida"] : [];
  const raw = (r: any) => [r.requests, +asQueries(r.cost_nano).toFixed(2), ...(dollars.value ? [r.cost_nano / 1e9] : [])];
  return [
    { title: "Por departamento", file: "departamentos", cols: ["Personas activas", "Respuestas", "Consultas", ...cost], rows: sorted(data.value.byDepartment), sub: () => "",
      cells: (r: any) => [r.id ? `${n(r.people)} de ${n(r.members)}` : n(r.people), ...base(r)], raw: (r: any) => [r.people, ...raw(r)] },
    { title: "Por usuario", file: "usuarios", cols: ["Último uso", "Días activos", "Respuestas", "Consultas", ...cost], rows: sorted(data.value.byUser), sub: (r: any) => r.departments ?? "Sin departamento",
      cells: (r: any) => [r.last_at ? date(r.last_at) : "", n(r.active_days), ...base(r)], raw: (r: any) => [r.last_at ? date(r.last_at) : "", r.active_days, ...raw(r)] },
    { title: "Por modelo", file: "modelos", cols: ["Personas", "Tiempo habitual", "Fallidas", ...tokens, "Por respuesta", "Respuestas", "Consultas", ...cost], rows: sorted(data.value.byModel), sub: () => "",
      cells: (r: any) => [n(r.people), seconds(r.duration_ms), n(r.failed), ...(root ? [n(r.input_tokens), n(r.output_tokens)] : []), per(r), ...base(r)],
      raw: (r: any) => [r.people, r.duration_ms == null ? "" : r.duration_ms / 1000, r.failed, ...(root ? [r.input_tokens, r.output_tokens] : []), !r.requests ? "" : dollars.value ? r.cost_nano / r.requests / 1e9 : +(asQueries(r.cost_nano) / r.requests).toFixed(2), ...raw(r)] },
  ];
});
/** Separador y coma decimal de Excel en español. Un texto que empieza como fórmula se neutraliza. */
const cell = (v: unknown) => typeof v === "number" ? String(v).includes("e") ? v.toFixed(9).replace(".", ",") : String(v).replace(".", ",") : `"${String(v ?? "").replace(/^(?=[=+\-@\t\r])/, "'").replaceAll('"', '""')}"`;
const csv = (name: string, head: string[], rows: unknown[][]) => save(`estadisticas-${name}-${from.value}-a-${to.value}.csv`, [head, ...rows].map((r) => r.map(cell).join(";")).join("\r\n"));
const usdHead = (cols: string[]) => cols.map((c) => (["Costo", "Por respuesta"].includes(c) ? `${c} (${dollars.value ? "USD" : "consultas"})` : c === "Tiempo habitual" ? `${c} (s)` : c));
</script>
<template>
  <div class="h-full overflow-y-auto"><div class="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
    <div class="flex items-center justify-between gap-4"><h1 class="text-2xl font-bold">Estadísticas</h1><button type="button" class="btn btn-main" @click="reporting = true">Generar reporte</button></div>
    <ReportDialog v-if="reporting" :from="from" :to="to" :department="department" :departments="options.departments" @close="reporting = false" />
    <div class="flex flex-wrap items-end gap-3">
      <div><label class="label" for="sp">Periodo</label><select id="sp" v-model="preset" class="field"><option v-for="(p, k) in presets" :key="k" :value="k">{{ p[0] }}</option></select></div>
      <template v-if="preset === 'custom'"><div><label class="label" for="sf">Desde</label><input id="sf" v-model="from" class="field" type="date" :max="to" /></div><div><label class="label" for="st">Hasta</label><input id="st" v-model="to" class="field" type="date" :min="from" :max="today" /></div></template>
      <div><label class="label" for="sd">Departamento</label><select id="sd" v-model="department" class="field"><option value="">Todos</option><option v-for="d in options.departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></div>
      <div><label class="label" for="su">Usuario</label><select id="su" v-model="user" class="field"><option value="">Todos</option><option v-for="u in options.users" :key="u.id" :value="u.id">{{ u.name }}</option></select></div>
      <div><label class="label" for="sm">Modelo</label><select id="sm" v-model="model" class="field"><option value="">Todos</option><option v-for="x in options.models" :key="x.id" :value="x.id">{{ x.display_name }}</option></select></div>
      <div><label class="label" for="sv">Mostrar por</label><select id="sv" v-model="measure" class="field"><option v-for="(n, k) in names" :key="k" :value="k">{{ n }}</option></select></div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="data" class="space-y-4" :class="{ 'opacity-60': loading }" :aria-busy="loading">
      <p v-if="data.simulated && dollars" class="rounded-md bg-warn px-3 py-2 text-sm text-warn-ink">Son importes simulados con precios reales. No hubo cargos en AWS.</p>
      <dl class="card grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4"><div v-for="[k, v, d] in tiles" :key="k"><dt class="text-sm text-muted">{{ k }}</dt><dd class="text-xl font-semibold">{{ v }}</dd><dd class="text-xs text-muted">{{ d }}</dd></div></dl>
      <section class="card p-4 text-sm"><h2 class="font-medium">Mes en curso, toda la organización</h2>
        <p class="mt-1">Van {{ amount(month.cost_nano) }}<template v-if="month.limit_nano !== null"> de {{ amount(month.limit_nano) }}</template>.
          <template v-if="month.projected !== null">A este ritmo, el mes cerraría en {{ amount(month.projected) }}.</template>
          <span v-if="month.limit_nano === null" class="text-muted"> No hay un tope mensual para la organización.</span></p>
        <p v-if="month.over" class="error mt-1">Superaría el tope: al alcanzarlo, las consultas se detienen hasta el mes siguiente.</p></section>
      <Columns :title="`${names[measure]} por ${weekly ? 'semana' : 'día'}`" :head="weekly ? 'Semana' : 'Día'" :items="series" :format="show" />
      <section v-for="t in tables" :key="t.title" class="card overflow-x-auto">
        <div class="flex items-center justify-between px-3 pt-3"><h2 class="font-medium">{{ t.title }}</h2><button v-if="t.rows.length" class="link" :aria-label="`Descargar ${t.title.toLowerCase()} para Excel`" @click="csv(t.file, [t.title.slice(4), ...usdHead(t.cols)], t.rows.map((r) => [r.label, ...t.raw(r)]))">Descargar para Excel</button></div>
        <table class="table"><thead><tr><th>{{ t.title.slice(4)[0]!.toUpperCase() + t.title.slice(5) }}</th><th v-for="c in t.cols" :key="c" class="num">{{ c }}</th></tr></thead><tbody>
          <tr v-for="r in t.rows" :key="r.id ?? ''"><td class="min-w-44">{{ r.label }}<div v-if="t.sub(r)" class="text-xs text-muted">{{ t.sub(r) }}</div><div class="mt-1.5 h-1.5"><div class="h-full rounded-r bg-accent" :style="{ width: `${(value(r) / max(t.rows)) * 100}%` }" /></div></td>
            <td v-for="(c, i) in t.cells(r)" :key="i" class="num whitespace-nowrap">{{ c }}</td></tr>
          <tr v-if="!t.rows.length"><td :colspan="t.cols.length + 1" class="text-muted">Sin consumo en este periodo.</td></tr></tbody></table>
      </section>
      <Columns :title="`${names[measure]} por hora del día`" head="Hora" :items="hours" :format="show" />
      <section class="card p-4 text-sm"><h2 class="font-medium">Personas sin uso en el periodo: {{ int(data.idle.length) }}</h2>
        <p v-if="!data.idle.length" class="mt-1 text-muted">Todas las personas activas usaron la plataforma.</p>
        <ul v-else class="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3"><li v-for="u in data.idle" :key="u.id">{{ u.label }} <span class="text-muted">{{ u.departments ?? "Sin departamento" }}</span></li></ul></section>
    </div>
  </div></div>
</template>
