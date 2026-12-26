<script setup lang="ts">
import { ref, useId } from "vue";
import { modelCost, modelReads, type ModelInfo } from "../api";
import { useMoney } from "../money";
export interface Limits { monthLimitNano: number | null; allowedModels: string[] | null }
const props = defineProps<{ monthLimitNano: number | null; allowedModels: string[] | null; models: ModelInfo[]; inheritLabel: string; hint: string }>();
const uid = useId();
const emit = defineEmits<{ save: [Limits]; cancel: [] }>();
const unlimited = ref(props.monthLimitNano === null), money = useMoney(), { dollars, unitName } = money, limit = ref(props.monthLimitNano === null ? (dollars.value ? 5 : 1000) : money.toInput(props.monthLimitNano));
const inherit = ref(props.allowedModels === null), picked = ref([...(props.allowedModels ?? props.models.map((m) => m.id))]);
const save = () => emit("save", { monthLimitNano: unlimited.value ? null : money.fromInput(limit.value), allowedModels: inherit.value ? null : picked.value });
</script>
<template>
  <form class="flex flex-wrap items-start gap-x-10 gap-y-4 py-2" @submit.prevent="save">
    <fieldset class="space-y-1.5"><legend class="label">Presupuesto mensual</legend>
      <label class="flex items-center gap-2"><input v-model="unlimited" type="radio" :value="true" />Sin límite propio</label>
      <label class="flex items-center gap-2"><input v-model="unlimited" type="radio" :value="false" />Limitar</label>
      <input v-if="!unlimited" v-model.number="limit" class="field" type="number" min="0" :max="dollars ? 1e6 : 1e8" step="any" required :aria-label="`Límite mensual en ${unitName}`" />
      <p class="max-w-56 text-xs text-muted">En {{ unitName }}. También aplican los demás topes de la organización.</p>
    </fieldset>
    <fieldset class="max-w-2xl flex-1 basis-80 space-y-1.5"><legend class="label">Modelos permitidos</legend>
      <label class="flex items-center gap-2"><input v-model="inherit" type="radio" :value="true" />{{ inheritLabel }}</label>
      <label class="flex items-center gap-2"><input v-model="inherit" type="radio" :value="false" />Solo estos</label>
      <ul class="grid gap-x-6 gap-y-3 py-1 pl-6 md:grid-cols-2">
        <li v-for="m in models" :key="m.id" class="flex items-start gap-2">
          <input v-if="!inherit" :id="`${uid}-${m.id}`" v-model="picked" type="checkbox" :value="m.id" class="mt-1" :aria-describedby="`${uid}-${m.id}-d`" />
          <div><label :for="`${uid}-${m.id}`" class="font-medium">{{ m.display_name }}</label>
            <p :id="`${uid}-${m.id}-d`" class="text-xs text-muted">{{ m.description }}<br />{{ modelReads(m) }}. {{ modelCost(m.cost_level, money.word.value) }}.</p></div>
        </li>
      </ul>
      <p class="max-w-md text-xs text-muted">{{ hint }}</p>
    </fieldset>
    <div class="ml-auto flex gap-2 self-end"><button type="button" class="btn" @click="emit('cancel')">Cancelar</button><button class="btn btn-main">Guardar límites</button></div>
  </form>
</template>
