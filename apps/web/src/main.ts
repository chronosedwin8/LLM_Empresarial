import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import { loadBrand } from "./brand";
import { isAdmin } from "./money";
import { useSession } from "./session";
import "./style.css";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/entrar", component: () => import("./views/Login.vue"), meta: { open: true } },
    { path: "/invitacion/:token", component: () => import("./views/Login.vue"), meta: { open: true } },
    { path: "/c/:id?", name: "chat", component: () => import("./views/Chat.vue") },
    { path: "/consumo", component: () => import("./views/Usage.vue") },
    { path: "/biblioteca", component: () => import("./views/Library.vue") },
    { path: "/creaciones", redirect: "/biblioteca" },
    { path: "/estadisticas", component: () => import("./views/Stats.vue"), meta: { admin: true } },
    { path: "/admin", component: () => import("./views/Admin.vue"), meta: { admin: true } },
    { path: "/:rest(.*)*", redirect: "/c" },
  ],
});
const app = createApp(App).use(createPinia());
router.beforeEach(async (to) => {
  const s = useSession();
  if (!s.loaded) await s.load().catch(() => { s.loaded = false; });
  if (to.meta.open) return true;
  if (!s.me) return "/entrar";
  if (to.meta.admin && !isAdmin(s.me.role)) return "/c";
  return true;
});
// Solo si había sesión: la comprobación inicial también responde 401 y no debe sacar de una invitación.
window.addEventListener("aiw:logout", () => { const s = useSession(); if (s.me) { s.me = null; void router.push("/entrar"); } });
// La identidad se aplica antes de dibujar, para que no se vea un cambio de colores.
void loadBrand().finally(() => app.use(router).mount("#app"));
