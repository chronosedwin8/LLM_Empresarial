<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../api";
const props = defineProps<{ source: { messageId?: string; content?: string; name?: string }; /** Hay al menos una tabla. */ sheet: boolean }>();
const emit = defineEmits<{ fail: [message: string] }>();
const open = ref(false), busy = ref(false), root = ref<HTMLElement>();
const FORMATS = { docx: "Word", pdf: "PDF", xlsx: "Excel" };
async function run(format: string) {
  open.value = false; busy.value = true;
  try {
    const f = await api("POST", "/exports", { ...props.source, format });
    Object.assign(document.createElement("a"), { href: `/api/files/${f.id}`, download: f.name }).click();
  } catch (e) { emit("fail", (e as Error).message); }
  busy.value = false;
}
const outside = (e: Event) => { if (!root.value?.contains(e.target as Node)) open.value = false; };
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
</script>
<template>
  <span ref="root" class="relative inline-block" @keydown.esc.stop="open = false">
    <button type="button" class="link" :disabled="busy" :aria-expanded="open" title="Se guarda también en tu biblioteca" @click="open = !open">{{ busy ? "Preparando…" : "Descargar como" }}</button>
    <span v-if="open" class="card absolute left-0 z-20 mt-1 flex min-w-28 flex-col p-1 shadow-lg" role="group" aria-label="Formato">
      <template v-for="(label, f) in FORMATS" :key="f"><button v-if="f !== 'xlsx' || sheet" type="button" class="rounded px-3 py-1.5 text-left text-sm text-ink hover:bg-soft" @click="run(f)">{{ label }}</button></template>
    </span>
  </span>
</template>
