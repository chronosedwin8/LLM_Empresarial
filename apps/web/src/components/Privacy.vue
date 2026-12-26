<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { api } from "../api";
import { useSession } from "../session";
const MODES = { hide: ["Ocultar", "Cada dato se cambia por un código antes de enviarlo. En la respuesta se vuelve a mostrar el dato real."], warn: ["Preguntar", "La persona decide si oculta los datos o los envía."], block: ["Bloquear", "El mensaje no se envía hasta que quiten los datos."], off: ["Desactivado", "Los mensajes se envían sin revisar."] } as const;
const KINDS = { CEDULA: "Cédula", TI: "Tarjeta de identidad, NUIP y registro civil", NIT: "NIT", TELEFONO: "Teléfono", CORREO: "Correo", DIRECCION: "Dirección", TARJETA: "Tarjeta bancaria", CUENTA: "Cuenta bancaria", NACIMIENTO: "Fecha de nacimiento", RESERVADO: "Nombres y términos de la lista" };
const s = useSession();
const mode = ref<keyof typeof MODES>("hide"), kinds = ref<string[]>([]), terms = ref(""), ready = ref(false), error = ref(""), saved = ref(false), busy = ref(false);
const sample = ref(""), result = ref<{ text: string; found: string }>();
const body = () => ({ mode: mode.value, off: Object.keys(KINDS).filter((k) => !kinds.value.includes(k)), terms: terms.value.split("\n").map((t) => t.trim()).filter(Boolean) });
onMounted(async () => {
  try { const p = await api("GET", "/admin/privacy"); mode.value = p.mode; kinds.value = Object.keys(KINDS).filter((k) => !p.off.includes(k)); terms.value = p.terms.join("\n"); ready.value = true; }
  catch (e) { error.value = (e as Error).message; }
});
watch([mode, kinds, terms], () => { saved.value = false; });
async function act(fn: () => Promise<unknown>) { error.value = ""; busy.value = true; try { await fn(); } catch (e) { error.value = (e as Error).message; } busy.value = false; }
const save = () => act(async () => { await api("PUT", "/admin/privacy", body()); s.me!.privacyMode = mode.value; saved.value = true; });
const test = () => act(async () => { result.value = await api("POST", "/admin/privacy/test", { text: sample.value, privacy: body() }); });
</script>
<template>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
  <div v-if="ready" class="grid items-start gap-4 lg:grid-cols-2">
    <form class="card space-y-5 p-4" @submit.prevent="save">
      <fieldset class="space-y-2"><legend class="label">Cuando un mensaje o archivo contiene datos personales</legend>
        <label v-for="([name, text], k) in MODES" :key="k" class="flex items-start gap-2"><input v-model="mode" type="radio" name="privacy" :value="k" class="mt-1" /><span><span class="font-medium">{{ name }}</span><span class="block text-sm text-muted">{{ text }}</span></span></label></fieldset>
      <fieldset :disabled="mode === 'off'" :class="{ 'opacity-60': mode === 'off' }"><legend class="label">Qué se protege</legend>
        <div class="grid gap-1.5 sm:grid-cols-2"><label v-for="(name, k) in KINDS" :key="k" class="flex items-start gap-2 text-sm"><input v-model="kinds" type="checkbox" :value="k" class="mt-0.5" /> {{ name }}</label></div></fieldset>
      <div><label class="label" for="pt">Nombres y términos por proteger</label><textarea id="pt" v-model="terms" class="field" rows="6" placeholder="Uno por línea" :disabled="mode === 'off'" /><p class="mt-1 text-xs text-muted">Se reconocen con o sin tildes y mayúsculas. Hasta 2.000.</p></div>
      <div class="flex items-center gap-3"><button class="btn btn-main" :disabled="busy">Guardar protección</button><span v-if="saved" class="text-sm text-muted" role="status">Protección guardada.</span></div>
    </form>
    <div class="space-y-4">
      <section class="card space-y-2 p-4 text-sm"><h2 class="font-medium">Lo que no se detecta</h2>
        <ul class="list-disc space-y-1 pl-5"><li>Los nombres de personas, salvo los de la lista.</li><li>Lo que aparece dentro de imágenes y PDF escaneados. Se avisa antes de enviarlos.</li><li>Datos escritos con letras o de formas poco comunes.</li></ul>
        <p>Al crear una imagen no se puede ocultar: siempre se pregunta antes de enviar.</p><p class="text-muted">La auditoría guarda el tipo y la cantidad, nunca el dato.</p></section>
      <form class="card space-y-3 p-4" @submit.prevent="test"><label class="label" for="ps">Probar un texto</label><textarea id="ps" v-model="sample" class="field" rows="4" maxlength="20000" placeholder="Usa datos inventados. No se guarda ni se envía a ningún modelo." />
        <button class="btn" :disabled="busy || !sample.trim()">Probar</button>
        <div v-if="result" class="text-sm" role="status"><p class="text-muted">{{ result.found ? `Se ocultaría: ${result.found}.` : "No se detectaron datos personales." }}</p><p class="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ result.text }}</p></div></form>
    </div>
  </div>
</template>
