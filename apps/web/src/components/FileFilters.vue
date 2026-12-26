<script setup lang="ts">
import { TYPES, type useFiles } from "../library";
import { formatLabel } from "../creations";
defineProps<{ filter: ReturnType<typeof useFiles>["filter"]; formats: { format: string; n: number }[] }>();
const views = { all: "Todos", generated: "Creados", upload: "Adjuntados", shared: "Compartidos conmigo" };
</script>
<template>
  <div class="space-y-3">
    <div class="flex flex-wrap gap-1" role="group" aria-label="Origen">
      <button v-for="(label, k) in views" :key="k" type="button" class="rounded-md px-2.5 py-1 text-sm hover:bg-soft" :class="filter.view === k ? 'bg-soft font-medium' : 'text-muted'" :aria-pressed="filter.view === k" @click="filter.view = k">{{ label }}</button>
    </div>
    <div class="flex flex-wrap gap-2">
      <input v-model="filter.q" class="field !w-auto min-w-40 flex-1" type="search" placeholder="Buscar por nombre, contenido o conversación" aria-label="Buscar archivos" />
      <select v-model="filter.type" class="field !w-auto" aria-label="Tipo"><option value="">Todos los tipos</option><option v-for="(n, k) in TYPES" :key="k" :value="k">{{ n }}</option></select>
      <select v-model="filter.format" class="field !w-auto" aria-label="Extensión"><option value="">Todas las extensiones</option><option v-for="f in formats" :key="f.format" :value="f.format" :title="formatLabel(f.format)">.{{ f.format }} ({{ f.n }})</option></select>
      <slot />
    </div>
  </div>
</template>
