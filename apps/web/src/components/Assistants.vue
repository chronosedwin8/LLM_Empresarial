<script setup lang="ts">
import { onMounted, ref } from "vue";
import Icon, { type IconName } from "./Icon.vue";
import { api, size, uploadTo, type ModelInfo } from "../api";
const ICONS: Partial<Record<IconName, string>> = { chat: "Conversación", pen: "Redacción", cap: "Educación", search: "Análisis", target: "Dirección", money: "Finanzas", cart: "Compras", people: "Personas", scale: "Jurídica", project: "Proyectos", flow: "Procesos", megaphone: "Comunicaciones", code: "Tecnología", data: "Datos", template: "Documentos" };
const STYLES = { precise: "Preciso: cifras, contratos y código", balanced: "Equilibrado", creative: "Creativo: ideas y campañas" };
interface Assistant { area: string; icon: IconName; style: keyof typeof STYLES; outputs: string[]; id: string; name: string; description: string; instructions: string; model_id: string | null; active: boolean; department_ids: string[]; files: { id: string; name: string; size_bytes: number }[] }
const props = defineProps<{ departments: { id: string; name: string }[]; models: ModelInfo[] }>();
const list = ref<Assistant[]>([]), ready = ref(false), editing = ref<Assistant>(), outputs = ref(""), error = ref(""), busy = ref(""), confirm = ref("");
const load = async () => { list.value = await api("GET", "/admin/assistants"); };
async function act(what: string, fn: () => Promise<unknown>) { error.value = ""; busy.value = what; try { await fn(); await load(); return true; } catch (e) { error.value = (e as Error).message; return false; } finally { busy.value = ""; } }
onMounted(async () => { await act("load", async () => {}); ready.value = true; });
const edit = (a?: Assistant) => { error.value = ""; outputs.value = a?.outputs.join("\n") ?? ""; editing.value = a ? { ...a, department_ids: [...a.department_ids], files: [...a.files] } : { id: "", area: "", icon: "chat", style: "balanced", outputs: [], name: "", description: "", instructions: "", model_id: null, active: true, department_ids: [], files: [] }; };
const save = (close: boolean) => act("save", async () => {
  const a = editing.value!, body = { area: a.area, icon: a.icon, style: a.style, outputs: outputs.value.split("\n").map((o) => o.trim()).filter(Boolean), name: a.name, description: a.description, instructions: a.instructions, modelId: a.model_id, active: a.active, departmentIds: a.department_ids };
  if (a.id) await api("PATCH", `/admin/assistants/${a.id}`, body); else a.id = (await api("POST", "/admin/assistants", body)).id;
  if (close) editing.value = undefined;
});
async function add(e: Event) {
  const el = e.target as HTMLInputElement, files = [...(el.files ?? [])]; el.value = "";
  // Los documentos pertenecen a un asistente guardado: uno nuevo se guarda primero.
  if (!files.length || (!editing.value!.id && !(await save(false)))) return;
  const a = editing.value!;
  await act("files", async () => { for (const f of files) a.files.push(await uploadTo(`/admin/assistants/${a.id}/files`, f)); });
}
const drop = (id: string) => act("files", async () => { const a = editing.value!; await api("DELETE", `/admin/assistants/${a.id}/files/${id}`); a.files = a.files.filter((f) => f.id !== id); });
const remove = (a: Assistant) => { if (confirm.value !== a.id) confirm.value = a.id; else { confirm.value = ""; void act("delete", () => api("DELETE", `/admin/assistants/${a.id}`)); } };
const who = (a: Assistant) => props.departments.filter((d) => a.department_ids.includes(d.id)).map((d) => d.name).join(", ") || "Toda la organización";
</script>
<template>
  <form v-if="editing" class="card max-w-3xl space-y-4 p-4" @submit.prevent="save(true)">
    <div class="grid gap-4 sm:grid-cols-2">
      <div><label class="label" for="an">Nombre</label><input id="an" v-model="editing.name" class="field" required maxlength="80" /></div>
      <div><label class="label" for="am">Modelo sugerido</label><select id="am" v-model="editing.model_id" class="field"><option :value="null">El predeterminado</option><option v-for="m in models" :key="m.id" :value="m.id">{{ m.display_name }}</option></select></div>
    </div>
    <div class="grid gap-4 sm:grid-cols-3">
      <div><label class="label" for="aa">Especialidad</label><input id="aa" v-model="editing.area" class="field" maxlength="40" /></div>
      <div><label class="label" for="ac">Icono</label><div class="flex items-center gap-2"><Icon :name="editing.icon" class="shrink-0 text-accent" /><select id="ac" v-model="editing.icon" class="field"><option v-for="(n, k) in ICONS" :key="k" :value="k">{{ n }}</option></select></div></div>
      <div><label class="label" for="ay">Estilo</label><select id="ay" v-model="editing.style" class="field" title="No se aplica mientras el modelo razona"><option v-for="(n, k) in STYLES" :key="k" :value="k">{{ n }}</option></select></div>
    </div>
    <div><label class="label" for="ad">Para qué sirve</label><input id="ad" v-model="editing.description" class="field" maxlength="200" placeholder="Lo verán las personas al elegirlo" /></div>
    <div><label class="label" for="ai">Instrucciones</label><textarea id="ai" v-model="editing.instructions" class="field" rows="9" required maxlength="12000" placeholder="Qué hace, con qué tono, qué formato entrega y qué debe evitar" /></div>
    <div><label class="label" for="ao">Entregables</label><textarea id="ao" v-model="outputs" class="field" rows="4" placeholder="Uno por línea" /><p class="mt-1 text-xs text-muted">Hasta 8. Aparecen como botones al elegir el asistente.</p></div>
    <fieldset><legend class="label">Documentos de consulta</legend>
      <ul v-if="editing.files.length" class="mb-2 space-y-1 text-sm" aria-label="Documentos del asistente"><li v-for="f in editing.files" :key="f.id" class="flex items-center gap-2"><span class="min-w-0 truncate">{{ f.name }}</span><span class="text-muted">{{ size(f.size_bytes) }}</span><button type="button" class="link" :disabled="!!busy" :aria-label="`Quitar ${f.name}`" @click="drop(f.id)">Quitar</button></li></ul>
      <label class="btn w-fit cursor-pointer focus-within:outline-2"><input type="file" multiple class="sr-only" aria-label="Agregar documentos" accept=".pdf,.docx,.xlsx,.pptx,.csv,.txt,.md" :disabled="!!busy || !editing.name.trim() || !editing.instructions.trim()" @change="add" />{{ busy === "files" ? "Procesando…" : "Agregar documentos" }}</label>
      <p class="mt-1 text-xs text-muted">Hasta 20, con texto. No vencen. Quienes usen el asistente podrán obtener su contenido al preguntar.<template v-if="!editing.id"> Escribe antes el nombre y las instrucciones.</template></p></fieldset>
    <fieldset><legend class="label">Quién lo usa</legend>
      <p v-if="!departments.length" class="text-sm text-muted">Toda la organización. Crea departamentos para limitarlo.</p>
      <template v-else><div class="flex flex-wrap gap-x-5 gap-y-1.5"><label v-for="d in departments" :key="d.id" class="flex items-center gap-2 text-sm"><input v-model="editing.department_ids" type="checkbox" :value="d.id" /> {{ d.name }}</label></div><p class="mt-1 text-xs text-muted">Si no marcas ninguno, lo usa toda la organización.</p></template></fieldset>
    <label class="flex items-center gap-2 text-sm"><input v-model="editing.active" type="checkbox" /> Disponible</label>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="flex justify-end gap-2"><button type="button" class="btn" @click="editing = undefined; error = ''">Cancelar</button><button class="btn btn-main" :disabled="!!busy">Guardar asistente</button></div>
  </form>
  <template v-else>
    <div class="flex flex-wrap items-center justify-between gap-3"><p class="max-w-2xl text-sm text-muted">Un asistente responde siempre con las mismas instrucciones y documentos. El modelo sugerido solo se aplica a quien tenga permiso para usarlo.</p><button class="btn btn-main" @click="edit()">Nuevo asistente</button></div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="card overflow-x-auto"><table class="table"><thead><tr><th>Asistente</th><th>Quién lo usa</th><th>Modelo</th><th class="num">Documentos</th><th></th></tr></thead><tbody>
      <tr v-for="a in list" :key="a.id" :class="{ 'opacity-60': !a.active }"><td><div class="flex items-center gap-2 font-medium"><Icon :name="a.icon" class="shrink-0 text-accent" />{{ a.name }}</div><div class="text-muted">{{ a.active ? a.description : "No disponible" }}</div></td><td>{{ who(a) }}</td><td>{{ models.find((m) => m.id === a.model_id)?.display_name ?? "Predeterminado" }}</td><td class="num">{{ a.files.length }}</td>
        <td class="num whitespace-nowrap"><button class="link" :aria-label="`Editar ${a.name}`" @click="edit(a)">Editar</button><button class="link" :class="{ '!text-danger': confirm === a.id }" :aria-label="`Eliminar ${a.name}`" @click="remove(a)" @blur="confirm = ''">{{ confirm === a.id ? "¿Eliminar?" : "Eliminar" }}</button></td></tr>
      <tr v-if="ready && !list.length"><td colspan="5" class="text-muted">Aún no hay asistentes.</td></tr></tbody></table></div>
  </template>
</template>
