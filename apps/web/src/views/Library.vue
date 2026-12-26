<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { api, carried, date, size, type LibraryFile } from "../api";
import FileFilters from "../components/FileFilters.vue";
import Preview from "../components/Preview.vue";
import ShareDialog from "../components/ShareDialog.vue";
import { formatLabel, fromFile, type Creation } from "../creations";
import { useFiles } from "../library";

const router = useRouter();
const { filter, files, formats, more, loading, error, load } = useFiles();
const LAYOUT = "aiw-biblioteca";
const layout = ref<"grid" | "list">((() => { try { return localStorage.getItem(LAYOUT) === "list" ? "list" : "grid"; } catch { return "grid"; } })());
watch(layout, (v) => { try { localStorage.setItem(LAYOUT, v); } catch { /* vale solo en esta visita */ } });
const selected = ref<string[]>([]), confirming = ref(false), sharing = ref<LibraryFile>(), open = ref<{ id: string; files: Creation[] }>();
const picked = computed(() => files.value.filter((f) => selected.value.includes(f.id)));
watch(files, (list) => { selected.value = selected.value.filter((id) => list.some((f) => f.id === id)); confirming.value = false; });
watch(selected, () => { confirming.value = false; });
const soon = (f: LibraryFile) => !!f.own && !!f.expires_at && Date.parse(f.expires_at) - Date.now() < 15 * 86_400_000;
const day = (s: string) => new Date(s).toLocaleDateString("es-CO", { dateStyle: "medium" });
const filtered = computed(() => !!(filter.q || filter.type || filter.format));

async function view(f: LibraryFile) {
  if (f.kind === "image") { window.open(`/api/files/${f.id}`, "_blank", "noopener"); return; }
  if (f.kind === "pdf") { Object.assign(document.createElement("a"), { href: `/api/files/${f.id}`, download: f.name }).click(); return; }
  try { open.value = { id: f.id, files: (await api<{ id: string; name: string; content: string }[]>("GET", `/files/${f.id}/text`)).map(fromFile) }; }
  catch (e) { error.value = (e as Error).message; }
}
function use(list: LibraryFile[]) {
  if (list.length > 10) { error.value = "Puedes adjuntar hasta 10 archivos por mensaje."; return; }
  carried.files = list; void router.push("/c");
}
async function remove() {
  if (!confirming.value) { confirming.value = true; return; }
  const ids = picked.value.filter((f) => f.own).map((f) => f.id);
  confirming.value = false;
  let failure = "";
  try { await api("POST", "/files/delete", { ids }); if (open.value && ids.includes(open.value.id)) open.value = undefined; selected.value = []; }
  catch (e) { failure = (e as Error).message; }
  await load();
  if (failure) error.value = failure;
}
</script>
<template>
  <div class="relative flex h-full">
    <div class="min-w-0 flex-1 overflow-y-auto"><div class="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <h1 class="text-2xl font-bold">Biblioteca</h1>
      <FileFilters :filter="filter" :formats="formats">
        <select v-model="filter.sort" class="field !w-auto" aria-label="Orden"><option value="recent">Más recientes</option><option value="name">Nombre</option><option value="size">Tamaño</option></select>
        <div class="flex" role="group" aria-label="Vista"><button type="button" class="btn !rounded-r-none" :class="{ '!bg-soft font-medium': layout === 'grid' }" :aria-pressed="layout === 'grid'" @click="layout = 'grid'">Cuadrícula</button><button type="button" class="btn !rounded-l-none !border-l-0" :class="{ '!bg-soft font-medium': layout === 'list' }" :aria-pressed="layout === 'list'" @click="layout = 'list'">Lista</button></div>
      </FileFilters>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div v-if="picked.length" class="card sticky top-2 z-10 flex flex-wrap items-center gap-2 px-3 py-2 text-sm" role="region" aria-label="Selección">
        <span class="mr-auto">{{ picked.length === 1 ? "1 archivo elegido" : `${picked.length} archivos elegidos` }}</span>
        <button class="btn btn-main" @click="use(picked)">Usar en un chat nuevo</button>
        <button v-if="picked.length === 1 && picked[0]!.own" class="btn" @click="sharing = picked[0]">Compartir</button>
        <button v-if="picked.every((f) => f.own)" class="btn" :class="{ '!border-danger !text-danger': confirming }" @click="remove">{{ confirming ? "¿Eliminar para siempre?" : "Eliminar" }}</button>
        <button class="link" @click="selected = []">Quitar selección</button>
      </div>
      <p v-if="!files.length" class="text-muted">{{ loading ? "Cargando…" : filtered ? "Ningún archivo coincide con la búsqueda." : filter.view === "shared" ? "Nadie de tu departamento ha compartido archivos contigo." : "Aún no tienes archivos. Los que adjuntes o crees en el chat aparecerán aquí." }}</p>
      <ul v-else-if="layout === 'grid'" class="grid grid-cols-2 gap-3 sm:grid-cols-3" :class="{ 'lg:grid-cols-4': !open }" aria-label="Archivos">
        <li v-for="f in files" :key="f.id" class="card relative overflow-hidden" :class="{ '!border-accent': selected.includes(f.id) || open?.id === f.id }">
          <input v-model="selected" type="checkbox" :value="f.id" class="absolute top-2 left-2 z-1 size-4" :aria-label="`Elegir ${f.name}`" />
          <button type="button" class="block h-36 w-full overflow-hidden border-b border-line bg-soft text-left" :aria-label="`Ver ${f.name}`" @click="view(f)">
            <img v-if="f.kind === 'image'" :src="`/api/files/${f.id}`" alt="" loading="lazy" class="size-full object-cover" />
            <span v-else-if="f.format === 'presentacion'" class="flex h-full items-end bg-accent p-3 font-head text-sm font-bold text-accent-ink">{{ /"titulo"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(f.snippet ?? "")?.[1]?.replace(/\\(.)/g, "$1") ?? "Presentación" }}</span>
            <span v-else class="block h-full px-3 pt-8 font-mono text-[10px] leading-snug whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{{ f.snippet?.replace(/^#+ |\*\*|^[|\s:-]+$/gm, "") || "PDF escaneado" }}</span>
          </button>
          <div class="p-2.5">
            <div class="truncate text-sm font-medium" :title="f.name">{{ f.name }}</div>
            <div class="truncate text-xs text-muted">{{ formatLabel(f.format) }}, {{ size(f.size_bytes) }}</div>
            <div class="truncate text-xs text-muted">{{ day(f.created_at) }}{{ f.own ? (f.shared ? ", compartido" : "") : `, de ${f.owner}` }}</div>
            <div v-if="soon(f)" class="text-xs text-danger">Se elimina el {{ day(f.expires_at!) }}</div>
            <RouterLink v-if="f.conversation_id" :to="`/c/${f.conversation_id}`" class="link -ml-1.5 block truncate" :title="f.conversation!">Ir a la conversación</RouterLink>
          </div>
        </li>
      </ul>
      <div v-else class="card overflow-x-auto"><table class="table"><thead><tr><th><span class="sr-only">Elegir</span></th><th>Archivo</th><th>Tamaño</th><th>Fecha</th><th>Conversación</th></tr></thead><tbody>
        <tr v-for="f in files" :key="f.id" :class="{ 'bg-soft': selected.includes(f.id) || open?.id === f.id }">
          <td><input v-model="selected" type="checkbox" :value="f.id" :aria-label="`Elegir ${f.name}`" /></td>
          <td class="max-w-72"><button class="block max-w-full truncate text-left font-medium hover:underline" :title="f.name" @click="view(f)">{{ f.name }}</button><div class="text-xs text-muted">{{ formatLabel(f.format) }}{{ f.own ? (f.shared ? ", compartido" : "") : `, de ${f.owner}` }}<span v-if="soon(f)" class="text-danger">, se elimina el {{ day(f.expires_at!) }}</span></div></td>
          <td class="whitespace-nowrap">{{ size(f.size_bytes) }}</td><td class="whitespace-nowrap text-muted">{{ date(f.created_at) }}</td>
          <td class="max-w-56"><RouterLink v-if="f.conversation_id" :to="`/c/${f.conversation_id}`" class="line-clamp-1 hover:underline">{{ f.conversation }}</RouterLink></td>
        </tr></tbody></table></div>
      <button v-if="more" class="btn" :disabled="loading" @click="load(true)">Ver más</button>
    </div></div>
    <Preview v-if="open" :files="open.files" :index="0" class="w-1/2 max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-full" @close="open = undefined" />
    <ShareDialog v-if="sharing" kind="files" :id="sharing.id" :name="sharing.name" @saved="load()" @close="sharing = undefined" />
  </div>
</template>
