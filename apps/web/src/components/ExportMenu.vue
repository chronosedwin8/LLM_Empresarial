<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../api";
const props = defineProps<{ source: { messageId?: string; content?: string; name?: string }; /** Hay al menos una tabla. */ sheet: boolean }>();
const emit = defineEmits<{ fail: [message: string] }>();
/** Hacia arriba cuando abajo lo taparía el borde de la zona que se desplaza. */
const up = ref(false);
function toggle() {
  let box = root.value?.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  const at = root.value!.getBoundingClientRect(), area = box?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  up.value = area.bottom - at.bottom < 130 && at.top - area.top > 130;
  open.value = !open.value;
}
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
    <button type="button" class="link" :disabled="busy" :aria-expanded="open" title="Se guarda también en tu biblioteca" @click="toggle">{{ busy ? "Preparando…" : "Descargar como" }}</button>
    <span v-if="open" class="card absolute left-0 z-20 flex min-w-28 flex-col p-1 shadow-lg" :class="up ? 'bottom-full mb-1' : 'top-full mt-1'" role="group" aria-label="Formato">
      <template v-for="(label, f) in FORMATS" :key="f"><button v-if="f !== 'xlsx' || sheet" type="button" class="rounded px-3 py-1.5 text-left text-sm text-ink hover:bg-soft" @click="run(f)">{{ label }}</button></template>
    </span>
  </span>
</template>
