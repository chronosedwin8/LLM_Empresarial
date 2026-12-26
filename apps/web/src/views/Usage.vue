<script setup lang="ts">
import { ref, watch } from "vue";
import { api, int, queries } from "../api";
import ReportDialog from "../components/ReportDialog.vue";
import { count, isAdmin, useMoney } from "../money";
import { useSession } from "../session";
const s = useSession(), admin = isAdmin(s.me?.role), money = useMoney(), { root, dollars, word } = money;
const reporting = ref(false);
const days = ref(30), data = ref<any>(), error = ref("");
watch(days, async () => { try { data.value = await api("GET", `/usage?days=${days.value}`); error.value = ""; } catch (e) { error.value = (e as Error).message; } }, { immediate: true });
const scopes: Record<string, string> = { tenant: "Organización", department: "Departamento", user: "Usuario" };
const spent = (b: any) => (admin ? b.spent_nano : b.spent_queries), limit = (b: any) => (admin ? b.limit_nano : b.limit_queries);
const amount = (v: number) => (admin ? money.show(v) : count(v));
const pct = (b: any) => (limit(b) ? Math.min(100, (spent(b) / limit(b)) * 100) : 100);
</script>
<template>
  <div class="h-full overflow-y-auto"><div class="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
    <div class="flex items-center justify-between gap-4">
      <h1 class="mr-auto text-2xl font-bold">Consumo</h1>
      <button v-if="s.me?.role === 'manager'" type="button" class="btn btn-main" @click="reporting = true">Generar reporte</button>
      <ReportDialog v-if="reporting" @close="reporting = false" />
      <select v-model="days" class="field !w-auto" aria-label="Periodo"><option :value="1">Último día</option><option :value="7">7 días</option><option :value="30">30 días</option><option :value="90">90 días</option></select>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template v-if="data">
      <p v-if="data.simulated && dollars" class="rounded-md bg-warn px-3 py-2 text-sm text-warn-ink">Son importes simulados con precios reales. No hubo cargos en AWS.</p>
      <p v-if="!dollars" class="text-sm text-muted">Una consulta equivale a leer unas nueve páginas y recibir una de respuesta. Las preguntas cortas gastan menos; los documentos largos, más.</p>
      <dl class="card grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
        <div v-for="[k, v] in admin ? [[word, money.show(data.total.cost_nano)], ['Respuestas', int(data.total.requests)], ...(root ? [['Tokens de entrada', int(data.total.input_tokens)], ['Tokens de salida', int(data.total.output_tokens)]] : [])] : [['Consultas usadas', queries(data.total.queries)], ['Respuestas', int(data.total.requests)]]" :key="k">
          <dt class="text-sm text-muted">{{ k }}</dt><dd class="text-lg font-semibold tabular-nums">{{ v }}</dd></div>
      </dl>
      <section v-if="data.budgets.length" class="card space-y-3 p-4">
        <h2 class="font-medium">{{ dollars ? "Presupuestos vigentes" : "Consultas incluidas" }}</h2>
        <div v-for="b in data.budgets" :key="b.id" class="text-sm">
          <div class="flex justify-between gap-2"><span>{{ scopes[b.scope] }}, {{ b.period === "day" ? "diario" : "mensual" }}</span><span class="tabular-nums">{{ amount(spent(b)) }} de {{ amount(limit(b)) }}</span></div>
          <div class="mt-1 h-1.5 rounded bg-soft"><div class="h-full rounded" :class="pct(b) >= 90 ? 'bg-danger' : 'bg-accent'" :style="{ width: `${pct(b)}%` }" /></div>
        </div>
      </section>
      <section v-for="[title, rows] in ([['Por modelo', data.byModel], ...(s.me?.role === 'member' ? [] : [['Por usuario', data.byUser], ['Por departamento', data.byDepartment]])] as [string, any[]][])" :key="title" class="card overflow-x-auto">
        <table class="table"><thead><tr><th>{{ title }}</th><th class="num">Respuestas</th><template v-if="root"><th class="num">Entrada</th><th class="num">Salida</th></template><th class="num">{{ word }}</th></tr></thead>
          <tbody><tr v-for="r in rows" :key="r.label"><td>{{ r.label }}</td><td class="num">{{ int(r.requests) }}</td><template v-if="root"><td class="num">{{ int(r.input_tokens) }}</td><td class="num">{{ int(r.output_tokens) }}</td></template><td class="num">{{ amount(admin ? r.cost_nano : r.queries) }}</td></tr>
            <tr v-if="!rows.length"><td colspan="5" class="text-muted">Sin consumo en este periodo.</td></tr></tbody></table>
      </section>
    </template>
  </div></div>
</template>
