<script setup lang="ts">
import { computed } from "vue";
import Icon from "./Icon.vue";
export interface Step { kind: "calc" | "search" | "read"; text: string; detail?: string; url?: string; sources?: { title: string; url: string }[]; error?: string }
const props = defineProps<{ steps: Step[]; live: boolean }>();
const DOING = { calc: "Calculando", search: "Buscando en internet", read: "Leyendo" }, DONE = { calc: "Cálculo", search: "Búsqueda", read: "Página" };
const summary = computed(() => {
  const n = (k: Step["kind"]) => props.steps.filter((s) => s.kind === k && !s.error).length, say = (x: number, one: string, many: string) => (x ? [x === 1 ? `1 ${one}` : `${x} ${many}`] : []);
  const parts = [...say(n("calc"), "cálculo exacto", "cálculos exactos"), ...say(n("search"), "búsqueda en internet", "búsquedas en internet"), ...say(n("read"), "página leída", "páginas leídas")];
  return parts.join(", ") || "Consultas sin resultado";
});
const last = computed(() => props.steps.at(-1)!);
const safe = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : undefined);
</script>
<template>
  <details class="mb-2 text-sm text-muted">
    <summary class="cursor-pointer rounded-md hover:text-ink">{{ live ? `${DOING[last.kind]}: ${last.text}` : summary }}</summary>
    <ol class="mt-2 space-y-2 border-l-2 border-line pl-3" aria-label="Consultas del modelo">
      <li v-for="(s, i) in steps" :key="i" class="flex gap-2">
        <Icon :name="s.kind === 'calc' ? 'data' : s.kind === 'search' ? 'globe' : 'template'" class="mt-0.5 !size-4 shrink-0" />
        <div class="min-w-0 [overflow-wrap:anywhere]">
          <a v-if="safe(s.url)" :href="safe(s.url)" target="_blank" rel="noopener noreferrer" class="text-ink underline">{{ s.text }}</a><span v-else class="text-ink">{{ DONE[s.kind] }}: {{ s.text }}</span>
          <p v-if="s.error" class="text-xs">{{ s.error }}</p>
          <ul v-if="s.sources?.length" class="mt-1 space-y-0.5 text-xs"><li v-for="x in s.sources" :key="x.url"><a v-if="safe(x.url)" :href="safe(x.url)" target="_blank" rel="noopener noreferrer" class="underline">{{ x.title }}</a></li></ul>
          <details v-if="s.detail" class="text-xs"><summary class="cursor-pointer">Ver la consulta</summary><pre class="mt-1 overflow-x-auto rounded bg-soft p-2 whitespace-pre-wrap">{{ s.detail }}</pre></details>
        </div>
      </li>
    </ol>
  </details>
</template>
