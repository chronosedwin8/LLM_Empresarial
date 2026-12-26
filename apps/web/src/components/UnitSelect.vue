<script setup lang="ts">
import { useMoney } from "../money";
const { unit } = useMoney();
</script>
<template>
  <select v-model="unit" class="field !w-auto !py-1" aria-label="Ver el consumo en" title="Ver el consumo en"><option value="usd">USD</option><option value="queries">Consultas</option></select>
</template>
