import { computed, ref } from "vue";
import { queries, usd } from "./api";
import { useSession } from "./session";

/** Solo Root puede elegir dólares; a los administradores el servidor ya les envía consultas. */
const KEY = "aiw:unidad", unit = ref<"usd" | "queries">(localStorage.getItem(KEY) === "queries" ? "queries" : "usd");
export const isAdmin = (role?: string) => role === "root" || role === "admin";
export const count = (n: number) => `${queries(n)} ${n >= 0.95 && n < 1.05 ? "consulta" : "consultas"}`;

export function useMoney() {
  const me = useSession().me!, root = me.role === "root", per = () => (root ? me.queryNano! : 1e9);
  const dollars = computed(() => root && unit.value === "usd"), scale = () => (dollars.value ? 1e9 : per());
  return {
    root, dollars,
    unit: computed({ get: () => unit.value, set: (v) => { unit.value = v; localStorage.setItem(KEY, v); } }),
    word: computed(() => (dollars.value ? "Costo" : "Consumo")),
    unitName: computed(() => (dollars.value ? "USD" : "consultas")),
    show: (nano: number) => (dollars.value ? usd(nano) : count(nano / per())),
    toInput: (nano: number) => +(nano / scale()).toFixed(dollars.value ? 6 : 1),
    fromInput: (v: number) => Math.round(v * scale()),
  };
}
