<script setup lang="ts">
import { nextTick, ref } from "vue";
import Icon, { type IconName } from "./Icon.vue";
import { tint } from "../tint";
export interface AssistantInfo { id: string; name: string; area: string; icon: IconName; outputs: string[]; description: string; model_id: string | null }
defineProps<{ list: AssistantInfo[]; selected?: string }>();
const emit = defineEmits<{ choose: [a: AssistantInfo] }>();
/** Una sola ficha, fuera de la cuadrícula, para que ningún contenedor la recorte. */
const tip = ref<AssistantInfo>(), box = ref<HTMLElement>(), place = ref({ left: "0px", top: "0px" });
async function show(a: AssistantInfo, e: Event) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  tip.value = a; await nextTick();
  const b = box.value?.getBoundingClientRect(); if (!b) return;
  const below = r.bottom + 8 + b.height <= innerHeight;
  place.value = { left: `${Math.max(8, Math.min(innerWidth - b.width - 8, r.left + r.width / 2 - b.width / 2))}px`, top: `${below ? r.bottom + 8 : Math.max(8, r.top - b.height - 8)}px` };
}
const hide = () => { tip.value = undefined; };
/** En pantallas táctiles no hay «pasar el mouse»: la descripción aparece al elegirlo. */
const hover = (a: AssistantInfo, e: PointerEvent) => { if (e.pointerType === "mouse") void show(a, e); };
const focus = (a: AssistantInfo, e: FocusEvent) => { if ((e.currentTarget as HTMLElement).matches(":focus-visible")) void show(a, e); };
</script>
<template>
  <div class="grid grid-cols-3 gap-2 sm:grid-cols-5" @wheel.passive="hide">
    <button v-for="a in list" :key="a.id" type="button" class="group flex flex-col items-center gap-2 rounded-lg border border-transparent px-1.5 py-3 text-center hover:border-line hover:bg-panel" :class="{ '!border-accent !bg-soft': selected === a.id }"
      :aria-pressed="selected === a.id" :aria-description="a.description" @click="hide(); emit('choose', a)" @pointerenter="hover(a, $event)" @pointerleave="hide" @focus="focus(a, $event)" @blur="hide" @keydown.esc="hide">
      <span class="grid size-14 place-items-center rounded-2xl transition-transform group-hover:scale-110 motion-reduce:transform-none" :style="tint(a.icon)"><Icon :name="a.icon" class="!size-7" /></span>
      <span class="text-sm leading-tight font-medium">{{ a.name }}</span>
    </button>
  </div>
  <Teleport to="body"><div v-if="tip" ref="box" role="tooltip" class="pointer-events-none fixed z-50 w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-panel p-3 text-left text-sm text-ink shadow-lg" :style="place">
    <p class="font-medium">{{ tip.name }}</p><p v-if="tip.description" class="mt-1 text-muted">{{ tip.description }}</p>
    <p v-if="tip.outputs.length" class="mt-2 text-xs"><span class="font-medium">Prepara:</span> {{ tip.outputs.join(", ") }}.</p></div></Teleport>
</template>
