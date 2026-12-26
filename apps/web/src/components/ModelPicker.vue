<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { modelCost, modelReads, modelReasons, type ModelInfo } from "../api";
import { useSession } from "../session";
const word = useSession().me?.role === "admin" ? "Costo" : "Consumo";
const props = defineProps<{ models: ModelInfo[] }>();
const value = defineModel<string>({ required: true });
const open = ref(false), root = ref<HTMLElement>(), trigger = ref<HTMLButtonElement>(), uid = useId();
const current = computed(() => props.models.find((m) => m.id === value.value));
async function toggle() {
  open.value = !open.value;
  if (open.value) { await nextTick(); root.value?.querySelector<HTMLInputElement>("input:checked")?.focus(); }
}
function close() { open.value = false; trigger.value?.focus(); }
const outside = (e: Event) => { if (open.value && !root.value?.contains(e.target as Node)) open.value = false; };
/** Las flechas cambian la opción sin cerrar; el clic real (detail > 0) elige y cierra.
    Se asigna aquí porque cerrar desmonta la lista antes de que llegue el evento change. */
const clicked = (e: MouseEvent, id: string) => { if (e.detail > 0) { value.value = id; close(); } };
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
</script>
<template>
  <div ref="root" class="relative" @keydown.esc.stop="close">
    <button ref="trigger" type="button" class="flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted hover:bg-soft hover:text-ink" :aria-label="`Modelo: ${current?.display_name}`" :aria-expanded="open" @click="toggle">
      <span class="truncate">{{ current?.display_name }}</span>
      <svg class="size-3 shrink-0" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m2.5 7.5 3.5-3.5 3.5 3.5" /></svg>
    </button>
    <fieldset v-if="open" class="card absolute bottom-full left-0 z-20 mb-2 max-h-[min(26rem,60vh)] w-96 max-w-[calc(100vw-7.5rem)] overflow-y-auto p-1.5 shadow-lg">
      <legend class="sr-only">Elige un modelo</legend>
      <label v-for="m in models" :key="m.id" class="flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 hover:bg-soft has-checked:bg-soft">
        <input v-model="value" type="radio" name="modelo" :value="m.id" class="mt-1" :aria-label="m.display_name" :aria-describedby="`${uid}-${m.id}`" @click="clicked($event, m.id)" @keydown.enter.prevent="close" />
        <span class="min-w-0"><span class="block text-sm font-medium">{{ m.display_name }}</span>
          <span :id="`${uid}-${m.id}`" class="block text-xs text-muted"><span class="block text-ink">{{ m.description }}</span>{{ modelReads(m) }}. {{ modelCost(m.cost_level, word) }}.{{ modelReasons(m) }}</span></span>
      </label>
    </fieldset>
  </div>
</template>
