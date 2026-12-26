<script setup lang="ts">
import { useRouter } from "vue-router";
import { useSession } from "./session";
const s = useSession();
const router = useRouter();
async function logout() { await s.logout(); await router.push("/entrar"); }
</script>
<template>
  <RouterView v-if="!s.me || $route.meta.open" />
  <div v-else class="flex h-full flex-col">
    <header class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-panel px-4 py-2 text-sm">
      <span class="font-semibold">AI Workspace</span>
      <span class="hidden text-muted sm:inline">{{ s.me.org }}</span>
      <nav class="flex flex-wrap gap-1" aria-label="Principal">
        <RouterLink v-for="[to, label] in [['/c', 'Chat'], ['/creaciones', 'Creaciones'], ['/consumo', 'Consumo'], ...(s.me.role === 'admin' ? [['/estadisticas', 'Estadísticas'], ['/admin', 'Administración']] : [])]" :key="to" :to="to!"
          class="rounded-md px-2.5 py-1 hover:bg-soft" :class="{ 'bg-soft font-medium': $route.path.split('/')[1] === to!.slice(1) }">{{ label }}</RouterLink>
      </nav>
      <span v-if="s.me.simulated" class="rounded bg-warn px-2 py-0.5 text-xs text-warn-ink">Modo simulado: sin costo en AWS</span>
      <span class="ml-auto hidden text-muted md:inline">{{ s.me.name }}</span>
      <button class="link max-md:ml-auto" @click="logout">Salir</button>
    </header>
    <main class="min-h-0 flex-1"><RouterView /></main>
  </div>
</template>
