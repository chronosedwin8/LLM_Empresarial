import { reactive, ref, watch } from "vue";
import { api, type LibraryFile } from "./api";

export const TYPES: Record<string, string> = { image: "Imágenes", pdf: "PDF", word: "Word", sheet: "Excel y CSV", slides: "Presentaciones", web: "Páginas web", code: "Código", text: "Texto", other: "Otros" };
/** Lista filtrable y paginada de archivos, para la biblioteca y el selector del chat. */
export function useFiles() {
  const filter = reactive({ view: "all", q: "", type: "", format: "", sort: "recent" });
  const files = ref<LibraryFile[]>([]), formats = ref<{ format: string; n: number }[]>([]), more = ref(false), loading = ref(true), error = ref("");
  let token = 0;
  async function load(append = false) {
    const t = ++token;
    loading.value = true; error.value = "";
    const p = new URLSearchParams({ q: filter.q, sort: filter.sort, offset: String(append ? files.value.length : 0), scope: filter.view === "shared" ? "shared" : "mine" });
    if (filter.view === "upload" || filter.view === "generated") p.set("origin", filter.view);
    if (filter.type) p.set("type", filter.type);
    if (filter.format) p.set("format", filter.format);
    try {
      const r = await api("GET", `/files?${p}`);
      if (t !== token) return;
      files.value = append ? [...files.value, ...r.files] : r.files; formats.value = r.formats; more.value = r.more;
    } catch (e) { if (t === token) error.value = (e as Error).message; }
    if (t === token) loading.value = false;
  }
  let timer: ReturnType<typeof setTimeout>;
  watch(() => filter.view, () => { filter.format = ""; });
  watch(filter, () => { clearTimeout(timer); timer = setTimeout(() => void load(), 200); });
  void load();
  return { filter, files, formats, more, loading, error, load };
}
