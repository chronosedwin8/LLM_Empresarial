<script setup lang="ts">
import { computed, ref } from "vue";
const props = defineProps<{ title: string; head: string; items: { label: string; short: string; value: number }[]; format: (v: number) => string }>();
const active = ref(-1);
/** Tope redondo del eje: 1, 2 o 5 por una potencia de 10. */
const top = computed(() => { const m = Math.max(...props.items.map((i) => i.value), 0); if (!m) return 1; const p = 10 ** Math.floor(Math.log10(m)); return [1, 2, 5, 10].map((k) => k * p).find((v) => v >= m)!; });
const ticks = computed(() => [1, 0.5, 0].map((k) => props.format(top.value * k)));
const marks = computed(() => { const n = props.items.length; return n < 2 ? [] : [0, Math.floor((n - 1) / 2), n - 1]; });
const empty = computed(() => props.items.every((i) => !i.value));
function move(e: KeyboardEvent) { const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (step) { e.preventDefault(); active.value = Math.min(props.items.length - 1, Math.max(0, active.value + step)); } }
</script>
<template>
  <section class="card p-4">
    <h2 class="font-medium">{{ title }}</h2>
    <p v-if="empty" class="mt-2 text-sm text-muted">Sin consumo en este periodo.</p>
    <template v-else>
      <div class="mt-3 flex gap-2 text-xs text-muted">
        <div class="flex h-40 flex-col justify-between text-right tabular-nums"><span v-for="(t, i) in ticks" :key="i" class="-my-2 whitespace-nowrap">{{ t }}</span></div>
        <div class="min-w-0 flex-1">
          <div class="relative h-40" tabindex="0" role="group" :aria-label="`${title}. Usa las flechas para recorrerla.`" @keydown="move" @focus="active < 0 && (active = items.length - 1)" @blur="active = -1" @mouseleave="active = -1">
            <div v-for="k in [0, 50, 100]" :key="k" class="absolute inset-x-0 h-px bg-line" :style="{ top: `${k}%` }" />
            <div class="absolute inset-0 flex">
              <div v-for="(d, i) in items" :key="d.label" class="flex h-full min-w-0 flex-1 items-end justify-center px-px" @mouseenter="active = i">
                <div class="w-full max-w-6 rounded-t bg-accent" :class="{ 'opacity-60': active >= 0 && active !== i }" :style="{ height: `${(d.value / top) * 100}%`, minHeight: d.value ? '2px' : 0 }" />
              </div>
            </div>
            <div v-if="items[active]" class="card pointer-events-none absolute -top-2 z-10 -translate-y-full px-2.5 py-1.5 whitespace-nowrap shadow-lg" role="status"
              :style="active < items.length / 2 ? { left: `${(active / items.length) * 100}%` } : { right: `${(1 - (active + 1) / items.length) * 100}%` }">
              <div class="text-sm font-semibold text-ink">{{ format(items[active]!.value) }}</div>{{ items[active]!.label }}</div>
          </div>
          <div class="mt-2 flex justify-between"><span v-for="i in marks" :key="i">{{ items[i]!.short }}</span></div>
        </div>
      </div>
      <details class="mt-2 text-sm"><summary class="cursor-pointer text-xs text-muted">Ver como tabla</summary>
        <div class="mt-2 max-h-64 overflow-y-auto"><table class="table"><thead><tr><th>{{ head }}</th><th class="num">Valor</th></tr></thead><tbody><tr v-for="d in items" :key="d.label"><td>{{ d.label }}</td><td class="num">{{ format(d.value) }}</td></tr></tbody></table></div></details>
    </template>
  </section>
</template>
