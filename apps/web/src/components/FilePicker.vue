<script setup lang="ts">
import { ref } from "vue";
import { date, size, type LibraryFile } from "../api";
import { useFiles } from "../library";
import Dialog from "./Dialog.vue";
import FileFilters from "./FileFilters.vue";
const props = defineProps<{ max: number }>();
const emit = defineEmits<{ close: []; choose: [files: LibraryFile[]] }>();
const { filter, files, formats, more, loading, error, load } = useFiles();
const chosen = ref<LibraryFile[]>([]);
</script>
<template>
  <Dialog title="Elegir de la biblioteca" @close="emit('close')">
    <template #default="{ close }">
      <div class="border-b border-line p-4"><FileFilters :filter="filter" :formats="formats" /></div>
      <div class="min-h-40 flex-1 overflow-y-auto p-2">
        <p v-if="error" class="error p-2" role="alert">{{ error }}</p>
        <p v-else-if="!files.length" class="p-2 text-sm text-muted">{{ loading ? "Cargando…" : "No hay archivos que coincidan." }}</p>
        <label v-for="f in files" :key="f.id" class="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-soft">
          <input v-model="chosen" type="checkbox" :value="f" :disabled="chosen.length >= props.max && !chosen.some((c) => c.id === f.id)" />
          <span class="min-w-0 flex-1"><span class="block truncate">{{ f.name }}</span><span class="block truncate text-xs text-muted">{{ size(f.size_bytes) }}, {{ date(f.created_at) }}{{ f.own ? "" : `, de ${f.owner}` }}</span></span>
          <img v-if="f.kind === 'image'" :src="`/api/files/${f.id}`" alt="" loading="lazy" class="size-10 rounded object-cover" />
        </label>
        <button v-if="more" type="button" class="btn m-2" :disabled="loading" @click="load(true)">Ver más</button>
      </div>
      <div class="flex justify-end gap-2 border-t border-line px-4 py-3"><button type="button" class="btn" @click="close">Cancelar</button><button type="button" class="btn btn-main" :disabled="!chosen.length" @click="emit('choose', chosen); close()">Adjuntar{{ chosen.length ? ` (${chosen.length})` : "" }}</button></div>
    </template>
  </Dialog>
</template>
