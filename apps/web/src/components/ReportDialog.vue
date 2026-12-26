<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { api, type ModelInfo } from "../api";
import Dialog from "./Dialog.vue";
const props = defineProps<{ from?: string; to?: string; department?: string; departments?: { id: string; name: string }[] }>();
const emit = defineEmits<{ close: [] }>();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const now = new Date(), y = now.getFullYear(), m = now.getMonth(), today = iso(now), ago = (n: number) => iso(new Date(y, m, now.getDate() - n + 1));
const PRESETS: Record<string, [string, string, string]> = {
  "30": ["Últimos 30 días", ago(30), today], month: ["Este mes", iso(new Date(y, m, 1)), today], last: ["Mes anterior", iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
  "90": ["Últimos 90 días", ago(90), today], year: ["Últimos 12 meses", ago(365), today], custom: ["Personalizado", "", ""],
};
const preset = ref(props.from ? "custom" : "30"), from = ref(props.from ?? ago(30)), to = ref(props.to ?? today);
watch(preset, (p) => { if (p !== "custom") [, from.value, to.value] = PRESETS[p]!; });
const department = ref(props.department ?? ""), format = ref("pdf"), modelId = ref(""), models = ref<(ModelInfo & { is_default: boolean })[]>([]);
const busy = ref(false), error = ref(""), done = ref<{ id: string; name: string; analyzed: boolean }>();
onMounted(async () => {
  try { models.value = (await api("GET", "/models")).filter((x: ModelInfo) => !x.capabilities.image_output); modelId.value = (models.value.find((x) => x.is_default) ?? models.value[0])?.id ?? ""; }
  catch (e) { error.value = (e as Error).message; }
});
const wrote = ref(false);
async function run() {
  busy.value = true; error.value = ""; done.value = undefined; wrote.value = !!modelId.value;
  try {
    const f = await api("POST", "/reports", { from: from.value, to: to.value, format: format.value, department: department.value || undefined, modelId: modelId.value || null });
    done.value = f;
    Object.assign(document.createElement("a"), { href: `/api/files/${f.id}`, download: f.name }).click();
  } catch (e) { error.value = (e as Error).message; }
  busy.value = false;
}
</script>
<template>
  <Dialog title="Generar reporte de uso" @close="emit('close')">
    <form class="space-y-4 overflow-y-auto p-4 text-sm" @submit.prevent="run">
      <p class="text-muted">Incluye indicadores, gráficos, uso por modelo{{ departments ? ", comparación entre departamentos" : "" }}, ranking de personas y quiénes no lo han usado, con el formato de la organización.</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <div><label class="label" for="rp">Periodo del reporte</label><select id="rp" v-model="preset" class="field"><option v-for="(p, k) in PRESETS" :key="k" :value="k">{{ p[0] }}</option></select></div>
        <div v-if="departments"><label class="label" for="rd">Departamento del reporte</label><select id="rd" v-model="department" class="field"><option value="">Todos</option><option v-for="d in departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></div>
        <template v-if="preset === 'custom'"><div class="sm:col-start-1"><label class="label" for="rf">Desde el día</label><input id="rf" v-model="from" class="field" type="date" :max="to" required /></div><div><label class="label" for="rt">Hasta el día</label><input id="rt" v-model="to" class="field" type="date" :min="from" :max="today" required /></div></template>
        <div class="sm:col-start-1"><label class="label" for="ra">Análisis escrito por</label><select id="ra" v-model="modelId" class="field"><option v-for="x in models" :key="x.id" :value="x.id">{{ x.display_name }}</option><option value="">Sin modelo, solo datos</option></select></div>
        <div><label class="label" for="ro">Formato del reporte</label><select id="ro" v-model="format" class="field"><option value="pdf">PDF</option><option value="docx">Word</option></select></div>
      </div>
      <p class="text-xs text-muted">{{ modelId ? "El modelo recibe totales por departamento, sin nombres de personas, y redacta el resumen, los hallazgos y las recomendaciones. Usa cerca de una consulta." : "El resumen se arma con reglas fijas y no consume consultas." }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="done" role="status">Reporte listo. También quedó en tu biblioteca. <a class="text-accent underline" :href="`/api/files/${done.id}`" :download="done.name">Descargar de nuevo</a><span v-if="wrote && !done.analyzed" class="block text-muted">El modelo no entregó un análisis confiable, así que el resumen se armó con reglas fijas. Las cifras están completas.</span></p>
      <div class="flex justify-end"><button class="btn btn-main" :disabled="busy">{{ busy ? "Preparando el reporte…" : "Generar" }}</button></div>
    </form>
  </Dialog>
</template>
