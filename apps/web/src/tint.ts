import type { IconName } from "./components/Icon.vue";
const COLORS: Partial<Record<IconName, string>> = {
  chat: "#21529b", pen: "#c03928", cap: "#21529b", search: "#0f766e", target: "#c03928", money: "#15803d", cart: "#b45309", people: "#7c3aed", scale: "#475569",
  project: "#0369a1", flow: "#0f766e", megaphone: "#be185d", code: "#4338ca", data: "#a16207",
};
/** Se mezcla con la tinta del tema: conserva el contraste en claro y en oscuro. */
export function tint(icon: IconName) {
  const c = COLORS[icon] ?? "var(--accent)";
  return { color: `color-mix(in srgb, ${c} 65%, var(--ink))`, background: `color-mix(in srgb, ${c} 16%, var(--panel))` };
}
