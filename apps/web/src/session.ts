import { defineStore } from "pinia";
import { api, ApiError } from "./api";

export interface Me { userId: string; tenantId: string; name: string; email: string; org: string; role: "root" | "admin" | "manager" | "member"; simulated: boolean; /** Lo permite la organización. */ webAllowed: boolean; /** Preferencia propia. */ webAccess: boolean; /** Hay buscador configurado; si no, solo se leen enlaces. */ webSearch: boolean; /** hide, warn, block u off. */ privacyMode: string; /** Valor de una consulta. Solo lo recibe Root. */ queryNano?: number }
export const useSession = defineStore("session", {
  state: () => ({ me: null as Me | null, loaded: false }),
  actions: {
    async load() {
      try { this.me = await api<Me>("GET", "/me"); }
      catch (e) { if (!(e instanceof ApiError && e.status === 401)) throw e; this.me = null; }
      this.loaded = true;
    },
    async logout() { await api("POST", "/logout"); this.me = null; },
  },
});
