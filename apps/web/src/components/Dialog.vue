<script setup lang="ts">
import { onMounted, ref } from "vue";
defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();
const box = ref<HTMLDialogElement>();
onMounted(() => box.value?.showModal());
</script>
<template>
  <dialog ref="box" class="m-auto max-h-[85vh] w-[min(40rem,calc(100vw-2rem))] flex-col rounded-lg border border-line bg-panel text-ink backdrop:bg-black/40 open:flex" :aria-label="title" @close="emit('close')" @click.self="box?.close()">
    <div class="flex items-start justify-between gap-3 border-b border-line px-4 py-3"><h2 class="min-w-0 font-semibold [overflow-wrap:anywhere]">{{ title }}</h2><button type="button" class="link" @click="box?.close()">Cerrar</button></div>
    <slot :close="() => box?.close()" />
  </dialog>
</template>
