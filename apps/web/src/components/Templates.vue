<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import { isAdmin } from "../money";
import { useSession } from "../session";
export interface Template { id: string; title: string; description: string; content: string; published: boolean; department_id: string | null; department: string | null; editable: boolean }
/** `manage`: solo las publicadas, para administrarlas. Sin él, se eligen para usarlas. */
const props = defineProps<{ manage?: boolean; start?: string }>();
const emit = defineEmits<{ use: [text: string] }>();
const admin = isAdmin(useSession().me?.role);
const list = ref<Template[]>([]), departments = ref<{ id: string; name: string }[]>([]), ready = ref(false), error = ref(""), find = ref(""), confirm = ref(""), busy = ref(false);
const filling = ref<Template>(), values = ref<Record<string, string>>({});
const editing = ref<Partial<Template>>();
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const shown = computed(() => list.value.filter((t) => (!props.manage || t.published) && plain(`${t.title} ${t.description}`).includes(plain(find.value.trim()))));
const groups = computed(() => ([["De la organización", shown.value.filter((t) => t.published)], ["Mis plantillas", shown.value.filter((t) => !t.published)]] as [string, Template[]][]).filter(([, l]) => l.length));
const FIELD = /\{\{\s*([^{}\n]{1,80}?)\s*\}\}/g;
const fieldsOf = (t: { content?: string }) => [...new Set([...(t.content ?? "").matchAll(FIELD)].map((m) => m[1]!))];
async function load() { list.value = await api("GET", "/templates"); }
onMounted(async () => {
  try { await load(); if (admin) departments.value = await api("GET", "/admin/departments"); const first = list.value.find((t) => t.id === props.start); if (first) use(first); }
  catch (e) { error.value = (e as Error).message; }
  ready.value = true;
});
function use(t: Template) { if (fieldsOf(t).length) { values.value = {}; filling.value = t; } else emit("use", t.content); }
/** Un campo vacío queda entre corchetes, para que se note y el modelo no lo invente. */
const apply = () => emit("use", filling.value!.content.replace(FIELD, (_, name: string) => values.value[name]?.trim() || `[${name}]`));
async function act(fn: () => Promise<unknown>) { error.value = ""; busy.value = true; try { await fn(); await load(); } catch (e) { error.value = (e as Error).message; } busy.value = false; }
const create = () => { editing.value = { title: "", description: "", content: "", published: !!props.manage, department_id: null }; };
const save = () => act(async () => {
  const t = editing.value!, body = { title: t.title, description: t.description, content: t.content, ...(admin && { published: t.published, departmentId: t.published ? t.department_id : null }) };
  await (t.id ? api("PATCH", `/templates/${t.id}`, body) : api("POST", "/templates", body));
  editing.value = undefined;
});
const remove = (t: Template) => { if (confirm.value !== t.id) confirm.value = t.id; else { confirm.value = ""; void act(() => api("DELETE", `/templates/${t.id}`)); } };
</script>
<template>
  <form v-if="filling" class="space-y-4" @submit.prevent="apply">
    <h3 class="font-medium">{{ filling.title }}</h3>
    <div v-for="(f, i) in fieldsOf(filling)" :key="f"><label class="label" :for="`tf${i}`">{{ f }}</label><textarea :id="`tf${i}`" v-model="values[f]" class="field" :rows="/nota|detalle|dato|contenido|acciones|cambio/i.test(f) ? 4 : 1" /></div>
    <p class="text-xs text-muted">Lo que dejes vacío quedará entre corchetes. Podrás revisar el mensaje antes de enviarlo.</p>
    <div class="flex justify-end gap-2"><button type="button" class="btn" @click="filling = undefined">Volver</button><button class="btn btn-main">Poner en el mensaje</button></div>
  </form>
  <form v-else-if="editing" class="space-y-4" @submit.prevent="save">
    <div><label class="label" for="tt">Título</label><input id="tt" v-model="editing.title" class="field" required maxlength="100" /></div>
    <div><label class="label" for="td">Para qué sirve</label><input id="td" v-model="editing.description" class="field" maxlength="200" /></div>
    <div><label class="label" for="tc">Texto</label><textarea id="tc" v-model="editing.content" class="field" rows="10" required maxlength="20000" />
      <p class="mt-1 text-xs text-muted">Escribe entre dobles llaves lo que cambia cada vez, por ejemplo <code v-pre>{{Fecha}}</code>. Al usarla se pedirá cada dato.<template v-if="fieldsOf(editing).length"> Campos: {{ fieldsOf(editing).join(", ") }}.</template></p></div>
    <div v-if="admin" class="flex flex-wrap items-end gap-4">
      <label v-if="!manage" class="flex items-center gap-2 py-2 text-sm"><input v-model="editing.published" type="checkbox" /> Publicar para otras personas</label>
      <div v-if="editing.published"><label class="label" for="tp">Quién la ve</label><select id="tp" v-model="editing.department_id" class="field"><option :value="null">Toda la organización</option><option v-for="d in departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="flex justify-end gap-2"><button type="button" class="btn" @click="editing = undefined; error = ''">Cancelar</button><button class="btn btn-main" :disabled="busy">Guardar plantilla</button></div>
  </form>
  <div v-else class="space-y-4">
    <div class="flex flex-wrap gap-2"><input v-model="find" class="field !w-auto min-w-40 flex-1" type="search" placeholder="Buscar" aria-label="Buscar plantillas" /><button type="button" class="btn" :class="{ 'btn-main': manage }" @click="create">Nueva plantilla</button></div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="ready && !groups.length && !error" class="text-sm text-muted">{{ find ? "Sin resultados." : "Aún no hay plantillas." }}</p>
    <section v-for="[name, items] in groups" :key="name"><h3 v-if="!manage" class="mb-1 text-sm font-medium text-muted">{{ name }}</h3>
      <ul class="divide-y divide-line" :aria-label="name">
        <li v-for="t in items" :key="t.id" class="flex flex-wrap items-center gap-2 py-2.5">
          <div class="min-w-48 flex-1"><p class="font-medium">{{ t.title }}</p><p v-if="t.description" class="text-sm text-muted">{{ t.description }}</p><p v-if="t.published && (manage || t.department)" class="text-xs text-muted">{{ t.department ?? "Toda la organización" }}</p></div>
          <button v-if="t.editable" type="button" class="link" :aria-label="`Editar ${t.title}`" @click="editing = { ...t }">Editar</button>
          <button v-if="t.editable" type="button" class="link" :class="{ '!text-danger': confirm === t.id }" :aria-label="`Eliminar ${t.title}`" @click="remove(t)" @blur="confirm = ''">{{ confirm === t.id ? "¿Eliminar?" : "Eliminar" }}</button>
          <button v-if="!manage" type="button" class="btn" :aria-label="`Usar ${t.title}`" @click="use(t)">Usar</button>
        </li>
      </ul></section>
  </div>
</template>
