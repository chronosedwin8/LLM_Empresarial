<script setup lang="ts">
import { ref } from "vue";
import { api } from "../api";
import { useSession } from "../session";
import Dialog from "./Dialog.vue";
const emit = defineEmits<{ close: [] }>();
const me = useSession().me!, current = ref(""), next = ref(""), again = ref(""), error = ref(""), done = ref(false), busy = ref(false);
async function save() {
  error.value = ""; done.value = false;
  if (next.value !== again.value) { error.value = "Las contraseñas nuevas no coinciden."; return; }
  busy.value = true;
  try { await api("POST", "/me/password", { current: current.value, next: next.value }); done.value = true; current.value = next.value = again.value = ""; }
  catch (e) { error.value = (e as Error).message; }
  busy.value = false;
}
</script>
<template>
  <Dialog title="Mi cuenta" @close="emit('close')">
    <form class="space-y-4 overflow-y-auto p-4" @submit.prevent="save">
      <p class="text-sm"><span class="font-medium">{{ me.name }}</span><br /><span class="text-muted">{{ me.email }}</span></p>
      <input type="hidden" autocomplete="username" :value="me.email" />
      <div><label class="label" for="pc">Contraseña actual</label><input id="pc" v-model="current" class="field" type="password" autocomplete="current-password" required /></div>
      <div><label class="label" for="pn">Contraseña nueva</label><input id="pn" v-model="next" class="field" type="password" autocomplete="new-password" minlength="12" required /><p class="mt-1 text-xs text-muted">Mínimo 12 caracteres. Se cerrarán tus otras sesiones.</p></div>
      <div><label class="label" for="pr">Repite la contraseña nueva</label><input id="pr" v-model="again" class="field" type="password" autocomplete="new-password" required /></div>
      <p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="done" class="text-sm" role="status">Contraseña cambiada.</p>
      <button class="btn btn-main" :disabled="busy">Cambiar contraseña</button>
    </form>
  </Dialog>
</template>
