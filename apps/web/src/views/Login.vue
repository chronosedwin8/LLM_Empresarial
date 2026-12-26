<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "../api";
import { brand } from "../brand";
import Logo from "../components/Logo.vue";
import { useSession } from "../session";
const route = useRoute();
const router = useRouter();
const token = route.params.token as string | undefined;
const email = ref(""), name = ref(""), password = ref(""), error = ref(""), busy = ref(false), invalid = ref(false);
onMounted(async () => {
  if (!token) return;
  try { email.value = (await api("GET", `/invite/${token}`)).email; }
  catch (e) { error.value = (e as Error).message; invalid.value = true; }
});
async function submit() {
  busy.value = true; error.value = "";
  try {
    if (token) await api("POST", `/invite/${token}`, { name: name.value, password: password.value });
    else await api("POST", "/login", { email: email.value, password: password.value });
    await useSession().load();
    await router.push("/c");
  } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <main class="flex min-h-full flex-col">
    <div class="stripe shrink-0" />
    <div class="flex flex-1">
    <!-- La portada de la plantilla institucional, sin alterar: solo se recorta por la izquierda, que es color plano. -->
    <div v-if="brand.files.includes('portada.jpg')" class="hidden flex-1 bg-cover bg-right lg:block" style="background-image: url(/api/brand/portada.jpg)" />
    <div class="grid flex-1 place-items-center p-4 lg:max-w-xl">
    <form class="w-full max-w-sm space-y-4 p-6" @submit.prevent="submit">
      <Logo class="mb-8 h-28" />
      <div>
        <h1 class="text-2xl font-bold">{{ token ? "Crea tu cuenta" : "Entrar a AI Workspace" }}</h1>
        <p v-if="token && !invalid" class="mt-1 text-sm text-muted">Te invitaron a unirte con {{ email }}.</p>
      </div>
      <template v-if="!invalid">
        <div v-if="!token"><label class="label" for="email">Correo</label><input id="email" v-model="email" class="field" type="email" autocomplete="username" required autofocus /></div>
        <div v-else><label class="label" for="name">Nombre</label><input id="name" v-model="name" class="field" autocomplete="name" required maxlength="100" /></div>
        <div>
          <label class="label" for="password">Contraseña</label>
          <input id="password" v-model="password" class="field" type="password" required :minlength="token ? 12 : undefined" :autocomplete="token ? 'new-password' : 'current-password'" />
          <p v-if="token" class="mt-1 text-xs text-muted">Mínimo 12 caracteres.</p>
        </div>
      </template>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button v-if="!invalid" class="btn btn-main w-full" :disabled="busy">{{ token ? "Crear cuenta" : "Entrar" }}</button>
      <RouterLink v-else class="btn w-full" to="/entrar">Ir a la entrada</RouterLink>
    </form></div></div>
  </main>
</template>
