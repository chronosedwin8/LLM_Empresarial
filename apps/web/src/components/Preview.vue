<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { frame, kindLabel, save, slidesHtml, slidesPptx, toHtml, type Creation } from "../creations";
import ExportMenu from "./ExportMenu.vue";
const props = defineProps<{ files: Creation[]; index: number; messageId?: string }>();
const emit = defineEmits<{ close: [] }>();
const error = ref("");
/** Solo lo que es un documento o una tabla se puede pasar a Word, PDF o Excel. */
const exportable = computed(() => /\.(md|csv|tsv|txt)$/i.test(file.value.name));
const file = computed(() => props.files[props.index]!);
const tab = ref<"view" | "code">("view"), box = ref<HTMLIFrameElement>(), copied = ref(false);
watch(file, (f) => { tab.value = f.kind ? "view" : "code"; copied.value = false; error.value = ""; }, { immediate: true });
const slides = ref(""), busy = ref(false);
watch(file, async (f) => {
  slides.value = "";
  if (f.kind !== "slides") return;
  try { const html = await slidesHtml(f.text, props.messageId); if (f === file.value) slides.value = html; } catch (e) { if (f === file.value) error.value = (e as Error).message; }
}, { immediate: true });
const source = computed(() => (file.value.kind === "slides" ? slides.value : frame(file.value, props.files)));
async function powerpoint() { busy.value = true; error.value = ""; try { await slidesPptx(file.value.text, props.messageId); } catch (e) { error.value = (e as Error).message; } busy.value = false; }
async function copy() { try { await navigator.clipboard.writeText(file.value.text); copied.value = true; setTimeout(() => (copied.value = false), 1500); } catch { /* el código sigue visible para copiarlo a mano */ } }
</script>
<template>
  <aside class="flex min-w-0 flex-col border-l border-line bg-panel" :aria-label="`Vista de ${file.name}`" @keydown.esc="emit('close')">
    <div class="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2">
      <div class="mr-auto min-w-0"><div class="truncate text-sm font-medium">{{ file.name }}</div><div class="text-xs text-muted">{{ kindLabel(file) }}</div></div>
      <button v-if="file.kind === 'slides'" class="link" :disabled="!slides" @click="box?.requestFullscreen(); box?.contentWindow?.focus()">Pantalla completa</button>
      <template v-else-if="file.kind">
        <button class="link" :class="{ 'bg-soft !text-ink': tab === 'view' }" :aria-pressed="tab === 'view'" @click="tab = 'view'">Vista previa</button>
        <button class="link" :class="{ 'bg-soft !text-ink': tab === 'code' }" :aria-pressed="tab === 'code'" @click="tab = 'code'">Código</button>
        <button v-if="tab === 'view' && file.kind !== 'document'" class="link" @click="box?.requestFullscreen()">Pantalla completa</button>
      </template>
      <button v-if="file.kind !== 'slides'" class="link" @click="copy">{{ copied ? "Copiado" : "Copiar" }}</button>
      <ExportMenu v-if="exportable" :source="{ content: file.text, name: file.name }" :sheet="/\.(csv|tsv)$/i.test(file.name) || /^\s*\|.*\|\s*$/m.test(file.text)" @fail="error = $event" />
      <template v-if="file.kind === 'slides'"><button class="link" :disabled="!slides" @click="save(file.name, slides)">Descargar HTML</button><button class="link" :disabled="busy" @click="powerpoint">{{ busy ? "Preparando…" : "PowerPoint" }}</button></template>
      <a v-else-if="file.href" class="link" :href="file.href" :download="file.name">Descargar</a>
      <button v-else class="link" @click="save(file.name, file.text)">Descargar</button>
      <button class="link" @click="emit('close')">Cerrar</button>
    </div>
    <p v-if="error" class="error px-3 py-2" role="alert">{{ error }}</p>
    <template v-if="tab === 'view' && file.kind">
      <div v-if="file.kind === 'document'" class="prose min-h-0 flex-1 overflow-y-auto p-5" v-html="toHtml(file.text, false)" />
      <p v-else-if="!source" class="p-5 text-muted">{{ error ? "" : "Preparando la presentación…" }}</p>
      <!-- Sin allow-same-origin: lo generado no puede leer la sesión ni la aplicación. -->
      <iframe v-else ref="box" :key="source" class="min-h-0 w-full flex-1 bg-white" sandbox="allow-scripts allow-forms allow-modals" allowfullscreen referrerpolicy="no-referrer" :srcdoc="source" @load="file.kind === 'slides' && box?.contentWindow?.focus()" :title="`Vista previa de ${file.name}`" />
    </template>
    <pre v-else class="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{{ file.text }}</pre>
  </aside>
</template>
