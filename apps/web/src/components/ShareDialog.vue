<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { api } from "../api";
import Dialog from "./Dialog.vue";
const props = defineProps<{ kind: "conversations" | "files"; id: string; name: string }>();
const emit = defineEmits<{ close: []; saved: [shared: boolean] }>();
interface Department { id: string; name: string; members: { id: string; name: string }[] }
const list = ref<Department[]>([]), departments = ref<string[]>([]), users = ref<string[]>([]), ready = ref(false), saving = ref(false), error = ref("");
const path = computed(() => `/${props.kind}/${props.id}/shares`);
onMounted(async () => {
  try {
    const [people, now] = await Promise.all([api<Department[]>("GET", "/colleagues"), api("GET", path.value)]);
    const known = new Set(people.flatMap((d) => d.members.map((m) => m.id)));
    list.value = people; departments.value = now.departments.filter((d: string) => people.some((p) => p.id === d)); users.value = now.users.filter((u: string) => known.has(u));
  } catch (e) { error.value = (e as Error).message; }
  ready.value = true;
});
async function save(close: () => void) {
  saving.value = true; error.value = "";
  try { await api("PUT", path.value, { departments: departments.value, users: users.value }); emit("saved", !!(departments.value.length || users.value.length)); close(); }
  catch (e) { error.value = (e as Error).message; }
  saving.value = false;
}
</script>
<template>
  <Dialog :title="`Compartir «${name}»`" @close="emit('close')">
    <template #default="{ close }">
      <form class="flex min-h-0 flex-col" @submit.prevent="save(close)">
        <div class="min-h-0 space-y-4 overflow-y-auto p-4">
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <p v-if="ready && !list.length && !error" class="text-sm text-muted">Aún no perteneces a ningún departamento. Pide al administrador que te asigne uno para poder compartir.</p>
          <template v-else-if="ready">
            <p class="text-sm text-muted">{{ kind === "conversations" ? "Podrán leer la conversación completa, continuarla y usar sus archivos y creaciones. Solo tú puedes renombrarla, compartirla o eliminarla." : "Podrán verlo, descargarlo y usarlo en sus chats. Solo tú puedes eliminarlo." }}</p>
            <fieldset v-for="d in list" :key="d.id">
              <label class="flex items-center gap-2 text-sm font-medium"><input v-model="departments" type="checkbox" :value="d.id" /> Todo {{ d.name }}</label>
              <label v-for="m in d.members" :key="m.id" class="ml-6 flex items-center gap-2 py-0.5 text-sm" :class="{ 'opacity-60': departments.includes(d.id) }"><input v-if="departments.includes(d.id)" type="checkbox" checked disabled /><input v-else v-model="users" type="checkbox" :value="m.id" /> {{ m.name }}</label>
              <p v-if="!d.members.length" class="ml-6 text-sm text-muted">No hay más personas en este departamento.</p>
            </fieldset>
          </template>
        </div>
        <div class="flex justify-end gap-2 border-t border-line px-4 py-3"><button type="button" class="btn" @click="close">Cancelar</button><button class="btn btn-main" :disabled="!ready || saving || !list.length">Guardar</button></div>
      </form>
    </template>
  </Dialog>
</template>
