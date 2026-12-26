import { reactive } from "vue";
import { api } from "./api";

export const brand = reactive({ custom: false, name: "", art: [] as string[], files: [] as string[] });
/** Aplica los colores de la organización. Sin identidad propia se conserva el estilo neutro. */
export async function loadBrand() {
  try {
    const b = await api("GET", "/brand");
    Object.assign(brand, { custom: b.custom, name: b.name, art: b.art, files: b.files });
    const set = (name: string, value: string) => document.documentElement.style.setProperty(name, value);
    set("--brand", b.colors.primary); set("--brand-accent", b.colors.accent); set("--brand-accent2", b.colors.accent2); set("--brand-dark", b.colors.dark);
  } catch { /* la aplicación funciona igual con el estilo neutro */ }
}
/** Dibujo de la línea gráfica, para un elemento con la clase `art`. */
export const art = (id?: string) => ({ "--art": id ? `url(/api/brand/linea-${id}.png)` : "none" });
/** Lo sirve la API: no forma parte de la aplicación compilada. */
export const image = (file: string) => `/api/brand/${file}`;
