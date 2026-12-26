<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import Logo from "./components/Logo.vue";
import AccountDialog from "./components/AccountDialog.vue";
import UnitSelect from "./components/UnitSelect.vue";
import { isAdmin } from "./money";
import { useSession } from "./session";
const s = useSession();
const router = useRouter(), account = ref(false);
async function logout() { await s.logout(); await router.push("/entrar"); }
</script>
<template>
  <RouterView v-if="!s.me || $route.meta.open" />
  <div v-else class="flex h-full flex-col">
    <div class="stripe shrink-0" />
    <header class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-panel px-4 py-2 text-sm">
      <RouterLink to="/c" class="flex items-center gap-3 rounded-md" aria-label="AI Workspace, inicio">
        <Logo class="h-12" /><span class="font-head text-lg leading-none font-bold">AI Workspace</span></RouterLink>
      <nav class="flex flex-wrap gap-1 font-head text-base" aria-label="Principal">
        <RouterLink v-for="[to, label] in [['/c', 'Chat'], ['/biblioteca', 'Biblioteca'], ['/consumo', 'Consumo'], ...(isAdmin(s.me.role) ? [['/estadisticas', 'Estadísticas'], ['/admin', 'Administración']] : [])]" :key="to" :to="to!"
          class="rounded-md px-2.5 py-1 hover:bg-soft" :class="{ 'bg-soft font-bold text-accent': $route.path.split('/')[1] === to!.slice(1) }">{{ label }}</RouterLink>
      </nav>
      <span v-if="s.me.simulated" class="rounded bg-warn px-2 py-0.5 text-xs text-warn-ink">Modo simulado: sin costo en AWS</span>
      <UnitSelect v-if="s.me.role === 'root'" class="ml-auto" />
      <button class="link" :class="{ 'ml-auto': s.me.role !== 'root' }" :aria-label="`Mi cuenta: ${s.me.name}`" @click="account = true"><span class="md:hidden">Cuenta</span><span class="hidden md:inline">{{ s.me.name }}</span></button>
      <button class="link" @click="logout">Salir</button>
    </header>
    <main class="min-h-0 flex-1"><RouterView /></main>
    <AccountDialog v-if="account" @close="account = false" />
  </div>
</template>
