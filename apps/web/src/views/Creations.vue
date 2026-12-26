<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api, date, type FileInfo } from "../api";
import { extract, isFile, kindLabel, save, type Creation } from "../creations";
import Preview from "../components/Preview.vue";
interface Picture { id: string; name: string; conversation: string; title: string; at: string }
const pictures = ref<Picture[]>([]);
interface Item { key: string; file: Creation; files: Creation[]; index: number; conversation: string; title: string; at: string }
const items = ref<Item[]>([]), loaded = ref(false), error = ref(""), search = ref(""), open = ref<Item>();
onMounted(async () => {
  try {
    const rows = await api<{ id: string; conversation_id: string; title: string; content: string; created_at: string; images: FileInfo[] }[]>("GET", "/creations");
    pictures.value = rows.flatMap((r) => r.images.map((f) => ({ id: f.id, name: f.name, conversation: r.conversation_id, title: r.title, at: r.created_at })));
    items.value = rows.flatMap((r) => { const files = extract(r.content); return files.map((file, index) => ({ key: `${r.id}-${index}`, file, files, index, conversation: r.conversation_id, title: r.title, at: r.created_at })).filter((i) => isFile(i.file)); });
  } catch (e) { error.value = (e as Error).message; }
  loaded.value = true;
});
const shownPictures = computed(() => { const q = search.value.trim().toLowerCase(); return pictures.value.filter((i) => `${i.name} ${i.title} imagen`.toLowerCase().includes(q)); });
const shown = computed(() => { const q = search.value.trim().toLowerCase(); return items.value.filter((i) => `${i.file.name} ${i.title} ${kindLabel(i.file)}`.toLowerCase().includes(q)); });
</script>
<template>
  <div class="relative flex h-full">
    <div class="min-w-0 flex-1 overflow-y-auto"><div class="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3"><h1 class="text-xl font-semibold">Creaciones</h1>
        <input v-if="items.length || pictures.length" v-model="search" class="field !w-64" type="search" placeholder="Buscar" aria-label="Buscar creaciones" /></div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-else-if="loaded && !items.length && !pictures.length" class="text-muted">Aún no tienes creaciones. Pide en el chat una imagen, una página web o un programa y aparecerá aquí.</p>
      <p v-else-if="loaded && !shown.length && !shownPictures.length" class="text-muted">Ninguna creación coincide con la búsqueda.</p>
      <ul v-if="shownPictures.length" class="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Imágenes">
        <li v-for="p in shownPictures" :key="p.id" class="card overflow-hidden">
          <a :href="`/api/files/${p.id}`" target="_blank" rel="noopener"><img :src="`/api/files/${p.id}`" :alt="p.name" loading="lazy" class="aspect-square w-full bg-soft object-contain" /></a>
          <div class="p-2"><RouterLink :to="`/c/${p.conversation}`" class="line-clamp-2 px-1 text-sm hover:underline">{{ p.title }}</RouterLink>
            <div class="flex items-center justify-between text-xs text-muted"><span class="px-1">{{ date(p.at) }}</span><a class="link" :href="`/api/files/${p.id}`" :download="p.name" :aria-label="`Descargar ${p.name}`">Descargar</a></div></div>
        </li>
      </ul>
      <div v-if="shown.length" class="card overflow-x-auto"><table class="table"><thead><tr><th>Archivo</th><th>Conversación</th><th>Fecha</th><th></th></tr></thead><tbody>
        <tr v-for="i in shown" :key="i.key" :class="{ 'bg-soft': open?.key === i.key }">
          <td><button class="text-left font-medium hover:underline" @click="open = i">{{ i.file.name }}</button><div class="text-xs text-muted">{{ kindLabel(i.file) }}</div></td>
          <td class="max-w-60"><RouterLink :to="`/c/${i.conversation}`" class="line-clamp-2 hover:underline">{{ i.title }}</RouterLink></td>
          <td class="whitespace-nowrap text-muted">{{ date(i.at) }}</td>
          <td class="num whitespace-nowrap"><button class="link" :aria-label="`Ver ${i.file.name}`" @click="open = i">{{ i.file.kind ? "Ver" : "Ver código" }}</button><button class="link" :aria-label="`Descargar ${i.file.name}`" @click="save(i.file.name, i.file.text)">Descargar</button></td>
        </tr></tbody></table></div>
    </div></div>
    <Preview v-if="open" :files="open.files" :index="open.index" class="w-1/2 max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-full" @close="open = undefined" />
  </div>
</template>
