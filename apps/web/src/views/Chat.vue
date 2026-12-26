<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api, ApiError, carried, int, levelName, size, upload, type FileInfo, type Level, type ModelInfo } from "../api";
import { brand, art } from "../brand";
import ExportMenu from "../components/ExportMenu.vue";
import FilePicker from "../components/FilePicker.vue";
import AssistantPicker, { type AssistantInfo as Assistant } from "../components/AssistantPicker.vue";
import Icon from "../components/Icon.vue";
import ModelPicker from "../components/ModelPicker.vue";
import Preview from "../components/Preview.vue";
import Dialog from "../components/Dialog.vue";
import Templates, { type Template } from "../components/Templates.vue";
import Steps, { type Step } from "../components/Steps.vue";
import ShareDialog from "../components/ShareDialog.vue";
import { extract, save, slidesHtml, slidesPptx, toHtml, type Creation } from "../creations";
import { count, useMoney } from "../money";
import { useSession } from "../session";

interface Msg { id: string; role: "user" | "assistant"; content: string; status: string; error?: string | null; model_id?: string; cost_nano?: number; queries?: number | null; input_tokens?: number; output_tokens?: number; estimated?: boolean; simulated?: boolean; usage_status?: string; cache_read_tokens?: number; context?: { sent: number; full: number } | null; steps?: Step[] | null; user_id?: string; author?: string; files?: FileInfo[]; /** Datos personales que se ocultaron al proveedor, por tipo. */ hidden?: string; hidden_count?: number }
interface Conv { id: string; title: string; model_id: string | null; archived_at: string | null; own: boolean; owner?: string; shared: boolean; assistant?: { id: string; name: string; available: boolean } | null }
interface Model extends ModelInfo { is_default: boolean }

const session = useSession(), me = session.me, money = useMoney(), { root, dollars } = money;
const conversation = ref<Conv>(), sharing = ref<Conv>(), picking = ref(false);
const route = useRoute(), router = useRouter();
const list = ref<Conv[]>([]), models = ref<Model[]>([]), messages = ref<Msg[]>([]);
const search = ref(""), archived = ref(false), menu = ref(false);
const modelId = ref(""), draft = ref(""), error = ref(""), sending = ref(false), copied = ref("");
const editing = ref(""), editText = ref(""), renaming = ref(""), renameText = ref(""), deleting = ref("");
/** Se elige antes del primer mensaje; después pertenece a la conversación. */
const assistants = ref<Assistant[]>([]), assistant = ref<Assistant>(), templates = ref<Template[]>([]), templating = ref<string>();
const loadStart = async () => { [assistants.value, templates.value] = await Promise.all([api<Assistant[]>("GET", "/assistants"), api<Template[]>("GET", "/templates")]); };
function choose(a?: Assistant) { assistant.value = assistant.value?.id === a?.id ? undefined : a; drawing.value = deck.value = false; pick(assistant.value?.model_id); box.value?.focus(); }
async function useTemplate(text: string) { draft.value = draft.value.trim() ? `${draft.value.trimEnd()}\n\n${text}` : text; drawing.value = deck.value = false; await nextTick(); grow(); box.value?.focus(); }
interface Pending { key: number; name: string; info?: FileInfo; error?: string; /** Ya estaba en la biblioteca: quitarlo del mensaje no lo borra. */ kept?: boolean }
const pending = ref<Pending[]>([]), dragging = ref(false), picker = ref<HTMLInputElement>();
const scroller = ref<HTMLElement>(), box = ref<HTMLTextAreaElement>();
let source: EventSource | undefined;
let loadToken = 0;
let retry: { key: string; signature: string } | undefined;

const current = computed(() => route.params.id as string | undefined);
const live = computed(() => messages.value.find((m) => m.status === "streaming"));
const modelName = (id?: string) => models.value.find((m) => m.id === id)?.display_name ?? id;
const preview = ref<{ files: Creation[]; index: number; messageId?: string }>();
async function fileAction(e: MouseEvent, m: Msg) {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-file]");
  if (!b) return;
  const files = extract(m.content), index = Number(b.dataset.file), file = files[index];
  if (!file) return;
  if (b.dataset.act === "view") preview.value = { files, index, messageId: m.id };
  else if (file.kind === "slides") {
    const html = b.dataset.act === "download", label = b.textContent;
    (b as HTMLButtonElement).disabled = true; b.textContent = "Preparando…"; error.value = "";
    try { if (html) save(file.name, await slidesHtml(file.text, m.id)); else await slidesPptx(file.text, m.id); } catch (e) { fail(e); }
    b.disabled = false; b.textContent = label;
  }
  else if (b.dataset.act === "download") save(file.name, file.text);
  else try { await navigator.clipboard.writeText(file.text); b.textContent = "Copiado"; setTimeout(() => (b.textContent = "Copiar"), 1500); } catch { error.value = "El navegador no permitió copiar."; }
}
const tokensOf = (m: Msg) => [`${int(m.input_tokens ?? 0)} tokens de entrada${m.cache_read_tokens ? ` (${int(m.cache_read_tokens)} reutilizados a menor precio)` : ""}, ${int(m.output_tokens ?? 0)} de salida.`,
  m.context && m.context.full > m.context.sent * 1.05 ? `Se envió cerca del ${Math.max(1, Math.round((m.context.sent / m.context.full) * 100))} % de lo que ocupa todo el historial.` : ""].join(" ").trim();
/** El detalle técnico solo le llega al administrador. */
const spent = (m: Msg) => `${root ? money.show(m.cost_nano ?? 0) : count(m.queries ?? 0)}${m.estimated ? " estimado" : ""}${m.simulated ? " (simulado)" : ""}`;

const loaded = ref(false);
/** Enviar espera a que carguen los modelos, para no perder un Enter temprano. */
const ready = api<Model[]>("GET", "/models").then((m) => { models.value = m; loaded.value = true; pick(); });
const chatModels = computed(() => models.value.filter((m) => !m.capabilities.image_output));
const imageModel = computed(() => models.value.find((m) => m.capabilities.image_output));
/** Internet se recuerda en la cuenta. Enviar espera a que el cambio quede guardado. */
let webSaved: Promise<unknown> = Promise.resolve();
function toggleWeb() {
  const now = session.me!, webAccess = !now.webAccess;
  now.webAccess = webAccess;
  webSaved = webSaved.then(() => api("PATCH", "/me", { webAccess })).catch((e) => { now.webAccess = !webAccess; fail(e); });
}
const drawing = ref(false), aspect = ref("");
/** Las opciones se escriben en el mensaje: se ven en el chat y se conservan al regenerar. */
const deck = ref(false), deckOptions = ref({ audience: "", slides: "10", tone: "" });
const deckRequest = (text: string) => `Crea una presentación de unas ${deckOptions.value.slides} diapositivas${deckOptions.value.audience.trim() ? ` para ${deckOptions.value.audience.trim()}` : ""}${deckOptions.value.tone ? `, con tono ${deckOptions.value.tone}` : ""}.\n\nTema y contenido: ${text}`;
const ASPECTS = { "": "Formato automático", "1:1": "Cuadrada", "16:9": "Horizontal", "9:16": "Vertical", "4:3": "Horizontal 4:3", "3:4": "Vertical 3:4" };
const model = computed(() => (drawing.value ? imageModel.value : chatModels.value.find((m) => m.id === modelId.value)));
const isImage = (id?: string) => !!id && id === imageModel.value?.id;
/** Adjunta la imagen creada para pedir cambios sobre ella. */
function modify(f: FileInfo) { drawing.value = true; attach([f]); }
/** Adjunta archivos que ya están guardados. */
function attach(files: FileInfo[]) {
  const fresh = files.filter((f) => !pending.value.some((p) => p.info?.id === f.id));
  if (pending.value.length + fresh.length > 10) { error.value = "Puedes adjuntar hasta 10 archivos por mensaje."; return; }
  for (const f of fresh) pending.value.push({ key: ++fileKey, name: f.name, info: f, kept: true });
  box.value?.focus();
}
/** Nivel de razonamiento preferido para cada modelo, en este navegador. */
const LEVELS_KEY = "aiw-razonamiento";
const readLevels = (): Record<string, Level> => { try { return JSON.parse(localStorage.getItem(LEVELS_KEY) ?? "{}") ?? {}; } catch { return {}; } };
const chosenLevels = ref(readLevels());
const levels = computed(() => model.value?.capabilities.reasoning_levels ?? []);
const reasoning = computed({
  get: () => { const own = chosenLevels.value[modelId.value]; return own && levels.value.includes(own) ? own : model.value?.capabilities.reasoning_default; },
  set: (v) => { if (!v) return; chosenLevels.value = { ...chosenLevels.value, [modelId.value]: v }; try { localStorage.setItem(LEVELS_KEY, JSON.stringify(chosenLevels.value)); } catch { /* sin almacenamiento: vale solo en esta visita */ } },
});
const DOCS = ".pdf,.docx,.xlsx,.pptx,.csv,.tsv,.txt,.md,.json,.xml,.html,.yaml,.yml,.log,.sql,.js,.ts,.py,.css";
const accept = computed(() => (model.value?.capabilities.image_input ? `${DOCS},.png,.jpg,.jpeg,.gif,.webp` : DOCS));
/** Formatos que el modelo elegido no puede leer; el servidor aplica la misma regla. */
const problem = (f: Pending) => f.error
  ?? (f.info?.kind === "image" && !model.value?.capabilities.image_input ? `${model.value?.display_name} no admite imágenes.` : undefined)
  ?? (f.info?.kind === "pdf" && !model.value?.capabilities.pdf_input ? `${model.value?.display_name} no puede leer PDF escaneados.` : undefined);
const blocked = computed(() => pending.value.some((f) => !f.info || problem(f)));
const broken = computed(() => pending.value.some((f) => problem(f)));
let fileKey = 0;
/** Enviar mientras se procesa un archivo espera a que termine, en lugar de perder el Enter. */
let uploads: Promise<unknown> = Promise.resolve();
const waiting = ref(false);
const addFiles = (files: Iterable<File>) => { const task = uploadAll(files); uploads = Promise.all([uploads, task]); return task; };
async function uploadAll(files: Iterable<File>) {
  const chosen = [...files];
  if (pending.value.length + chosen.length > 10) { error.value = "Puedes adjuntar hasta 10 archivos por mensaje."; return; }
  error.value = "";
  // De uno en uno: el servidor limita cuántos procesa a la vez.
  const queue = chosen.map((file) => { pending.value.push({ key: ++fileKey, name: file.name }); return { file, key: fileKey }; });
  for (const { file, key } of queue) {
    const item = () => pending.value.find((p) => p.key === key);
    if (!item()) continue;
    try {
      const info = await upload(file);
      const p = item();
      if (p) p.info = info; else void api("DELETE", `/files/${info.id}`).catch(() => {});
    } catch (e) { const p = item(); if (p) p.error = (e as Error).message; }
  }
}
function dropFile(f: Pending) {
  pending.value = pending.value.filter((p) => p.key !== f.key);
  if (f.info && !f.kept) void api("DELETE", `/files/${f.info.id}`).catch(() => {});
}
function chosen(e: Event) { const el = e.target as HTMLInputElement; if (el.files) void addFiles(el.files); el.value = ""; }
function paste(e: ClipboardEvent) { const files = e.clipboardData?.files; if (files?.length) { e.preventDefault(); void addFiles(files); } }
function dropped(e: DragEvent) { dragging.value = false; if (e.dataTransfer?.files.length) void addFiles(e.dataTransfer.files); }

const fail = (e: unknown) => { error.value = (e as Error).message; };
async function loadList() {
  const q = search.value;
  const rows = await api<Conv[]>("GET", `/conversations?archived=${archived.value ? 1 : 0}&q=${encodeURIComponent(q)}`);
  if (q === search.value) list.value = rows;
}
let timer: ReturnType<typeof setTimeout>;
watch([search, archived], () => { clearTimeout(timer); timer = setTimeout(() => loadList().catch(fail), 200); });

function atBottom() { const s = scroller.value; return !s || s.scrollHeight - s.scrollTop - s.clientHeight < 80; }
async function toBottom() { await nextTick(); scroller.value?.scrollTo({ top: scroller.value.scrollHeight }); }
function pick(id?: string | null) {
  const all = chatModels.value;
  modelId.value = (all.find((m) => m.id === id) ?? all.find((m) => m.is_default) ?? all[0])?.id ?? "";
  if (!all.length && imageModel.value) drawing.value = true;
}

async function open(id?: string) {
  source?.close();
  const t = ++loadToken, before = modelId.value;
  error.value = ""; editing.value = ""; menu.value = false; asking.value = undefined;
  if (!id) { messages.value = []; conversation.value = undefined; assistant.value = undefined; pick(); loadStart().catch(fail); return; }
  try {
    const c = await api("GET", `/conversations/${id}`);
    if (t !== loadToken) return;
    messages.value = c.messages; conversation.value = c;
    if (modelId.value === before) pick(c.model_id); // si eligió otro mientras cargaba, se respeta
    await toBottom();
    if (live.value) listen(live.value.id);
  } catch (e) {
    if (t !== loadToken) return;
    messages.value = []; conversation.value = undefined;
    if (e instanceof ApiError && e.status === 404) await router.replace("/c");
    else fail(e);
  }
}
/** En un chat compartido, trae lo que escriba la otra persona. */
async function follow() {
  const id = current.value, t = loadToken;
  if (!id || !conversation.value?.shared || document.hidden || sending.value || live.value || editing.value) return;
  try {
    const { last_id } = await api("GET", `/conversations/${id}/state`);
    if (t !== loadToken || sending.value || live.value || editing.value || last_id === (messages.value.at(-1)?.id ?? null)) return;
    const c = await api("GET", `/conversations/${id}`);
    if (t !== loadToken || sending.value || live.value || editing.value) return;
    const stick = atBottom();
    messages.value = c.messages;
    if (stick) await toBottom();
    const running = messages.value.find((m) => m.status === "streaming");
    if (running) listen(running.id);
  } catch (e) { if (t === loadToken && e instanceof ApiError && e.status === 404) { await router.replace("/c"); error.value = "Esta conversación ya no está compartida contigo."; await loadList().catch(() => {}); } }
}
const poll = setInterval(() => void follow(), 5000);
function listen(id: string) {
  source?.close();
  const es = (source = new EventSource(`/api/messages/${id}/stream`));
  const target = () => messages.value.find((m) => m.id === id);
  const apply = (fn: (m: Msg) => void) => { const m = target(); if (!m) return; const stick = atBottom(); fn(m); if (stick) void toBottom(); };
  // Al reconectar, el servidor reenvía todo lo generado: snapshot reemplaza, delta agrega.
  es.addEventListener("snapshot", (e) => apply((m) => { const d = JSON.parse(e.data); m.content = d.text; if (d.steps) m.steps = d.steps; }));
  es.addEventListener("steps", (e) => apply((m) => { m.steps = JSON.parse(e.data).steps; }));
  es.addEventListener("delta", (e) => apply((m) => { m.content += JSON.parse(e.data).text; }));
  es.addEventListener("done", (e) => { es.close(); apply((m) => Object.assign(m, JSON.parse(e.data))); void loadList().catch(fail); });
  es.onerror = () => { if (es.readyState === EventSource.CLOSED) error.value = "Se perdió la conexión. Recarga para ver la respuesta."; };
}
/** Pregunta pendiente sobre los datos personales de un mensaje que no se ha enviado. */
const asking = ref<{ message: string; canHide: boolean; again: (choice: "hide" | "send") => Promise<unknown> }>();
const answer = async (choice: "hide" | "send") => { const a = asking.value; asking.value = undefined; await a?.again(choice); };
/** Al regenerar o editar se conserva el tipo de respuesta: una imagen se vuelve a crear como imagen. */
async function send(content: string | undefined, replaceMessageId?: string, fileIds: string[] = [], image = drawing.value, personalData?: "hide" | "send", retryWith?: (choice: "hide" | "send") => Promise<unknown>): Promise<boolean> {
  const target = image ? imageModel.value?.id : modelId.value;
  if (sending.value || live.value || !target) return false;
  const options = image ? { modelId: target, aspect: aspect.value || undefined } : { modelId: target, reasoning: reasoning.value };
  sending.value = true; error.value = ""; asking.value = undefined;
  try {
    let id = current.value;
    if (!id) {
      id = (await api("POST", "/conversations", { assistantId: image ? null : assistant.value?.id })).id as string;
      await router.replace(`/c/${id}`);
    }
    // Reintentar el mismo envío tras un fallo de red reutiliza la clave y no cobra dos veces.
    const signature = JSON.stringify([id, content, replaceMessageId, options, fileIds, personalData]);
    if (retry?.signature !== signature) retry = { key: crypto.randomUUID(), signature };
    try { await api("POST", `/conversations/${id}/messages`, { content, replaceMessageId, fileIds, ...options, personalData, idempotencyKey: retry.key }); }
    catch (e) { if (e instanceof ApiError && e.status) retry = undefined; throw e; }
    retry = undefined;
    await open(id);
    void loadList().catch(fail); // sin esperarla: si no, un Enter rápido se perdería
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.code.startsWith("personal_data") && e.status === 409)
      asking.value = { message: e.message, canHide: e.code === "personal_data", again: retryWith ?? ((choice) => send(content, replaceMessageId, fileIds, image, choice)) };
    else fail(e);
    return false;
  }
  finally { sending.value = false; }
}
async function submit(choice?: "hide" | "send") {
  if (!draft.value.trim() || waiting.value) return;
  waiting.value = true;
  try { await Promise.all([ready, uploads, webSaved]); } catch (e) { fail(e); return; } finally { waiting.value = false; }
  const text = draft.value.trim();
  if (!text || blocked.value) return;
  if (await send(deck.value ? deckRequest(text) : text, undefined, pending.value.map((f) => f.info!.id), drawing.value, choice, submit)) { deck.value = false; draft.value = ""; pending.value = []; await nextTick(); grow(); }
}
async function saveEdit(m: Msg, choice?: "hide" | "send") { const text = editText.value.trim(); if (text && (await send(text, m.id, [], isImage(messages.value[messages.value.indexOf(m) + 1]?.model_id), choice, (c) => saveEdit(m, c)))) editing.value = ""; }
const stop = () => live.value && api("POST", `/messages/${live.value.id}/stop`).catch(fail);
async function copy(m: Msg) { try { await navigator.clipboard.writeText(m.content); copied.value = m.id; setTimeout(() => (copied.value = ""), 1500); } catch { error.value = "El navegador no permitió copiar."; } }
async function rename(c: Conv) {
  const title = renameText.value.trim(); renaming.value = "";
  if (title && title !== c.title) try { await api("PATCH", `/conversations/${c.id}`, { title }); await loadList(); } catch (e) { fail(e); }
}
async function archive(c: Conv) { try { await api("PATCH", `/conversations/${c.id}`, { archived: !c.archived_at }); await loadList(); } catch (e) { fail(e); } }
async function remove(c: Conv) {
  if (deleting.value !== c.id) { deleting.value = c.id; return; }
  deleting.value = "";
  try { await api("DELETE", `/conversations/${c.id}`); if (current.value === c.id) await router.push("/c"); await loadList(); } catch (e) { fail(e); }
}
function grow() { const b = box.value; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 220)}px`; } }
const enter = (e: KeyboardEvent) => { if (!e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); } };
const vFocus = { mounted: (el: HTMLElement) => el.focus() };

watch(current, (id) => { preview.value = undefined; if (!sending.value) drawing.value = deck.value = false; if (!sending.value) void open(id); });
onMounted(async () => {
  attach(carried.files); carried.files = [];
  try { await ready; pick(modelId.value); await Promise.all([loadList(), current.value ? open(current.value) : loadStart()]); } catch (e) { fail(e); }
});
onBeforeUnmount(() => { source?.close(); clearTimeout(timer); clearInterval(poll); loadToken++; });
</script>
<template>
  <div class="relative flex h-full">
    <aside class="w-72 shrink-0 flex-col border-r border-line bg-side max-md:absolute max-md:inset-y-0 max-md:z-10" :class="menu ? 'flex' : 'hidden md:flex'" aria-label="Conversaciones">
      <div class="space-y-2 p-3">
        <RouterLink to="/c" class="btn btn-main w-full" @click="menu = false">Nueva conversación</RouterLink>
        <input v-model="search" class="field" type="search" placeholder="Buscar" aria-label="Buscar conversaciones" />
      </div>
      <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <li v-for="c in list" :key="c.id" class="group rounded-md" :class="c.id === current ? 'bg-soft' : 'hover:bg-soft'">
          <input v-if="renaming === c.id" v-model="renameText" v-focus class="field" aria-label="Nuevo título" maxlength="120" @keydown.enter="rename(c)" @keydown.esc="renaming = ''" @blur="renaming && rename(c)" />
          <RouterLink v-else :to="`/c/${c.id}`" class="block truncate px-2.5 py-2 text-sm" :title="c.title" @click="menu = false">{{ c.title }}<span v-if="c.shared" class="block truncate text-xs text-muted">{{ c.own ? "Compartida" : `De ${c.owner}` }}</span></RouterLink>
          <div v-if="c.own && c.id === current && renaming !== c.id" class="flex flex-wrap px-1 pb-1">
            <button class="link" @click="sharing = c">Compartir</button>
            <button class="link" @click="renaming = c.id; renameText = c.title">Renombrar</button>
            <button class="link" @click="archive(c)">{{ c.archived_at ? "Restaurar" : "Archivar" }}</button>
            <button class="link" :class="{ 'font-medium !text-danger': deleting === c.id }" @click="remove(c)" @blur="deleting = ''">{{ deleting === c.id ? "¿Eliminar?" : "Eliminar" }}</button>
          </div>
        </li>
        <li v-if="!list.length" class="px-2.5 py-2 text-sm text-muted">{{ search ? "Sin resultados." : archived ? "No hay archivadas." : "Aún no hay conversaciones." }}</li>
      </ul>
      <label class="flex items-center gap-2 border-t border-line p-3 text-sm text-muted"><input v-model="archived" type="checkbox" /> Ver archivadas</label>
    </aside>

    <section class="flex min-w-0 flex-1 flex-col">
      <button class="link m-2 self-start md:hidden" @click="menu = !menu">{{ menu ? "Cerrar" : "Conversaciones" }}</button>
      <p v-if="conversation?.shared" class="border-b border-line px-4 py-1.5 text-center text-xs text-muted">{{ conversation.own ? "Conversación compartida con tu equipo." : `Conversación de ${conversation.owner}. Lo que envíes aquí cuenta en tu consumo.` }}</p>
      <p v-if="conversation?.assistant" class="border-b border-line px-4 py-1.5 text-center text-xs text-muted">{{ conversation.assistant.available ? `Asistente: ${conversation.assistant.name}` : `El asistente ${conversation.assistant.name} ya no está disponible. La conversación continúa sin él.` }}</p>
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto max-w-3xl space-y-6 px-4 py-6">
          <div v-if="!messages.length" class="text-center" :class="!current && (assistants.length || templates.length) ? 'pt-[6vh]' : 'pt-[18vh]'">
            <h1 class="text-3xl font-bold">¿En qué trabajamos?</h1>
            <p class="mt-2 text-muted">Escribe tu consulta. Cada respuesta muestra {{ dollars ? "su costo" : "cuántas consultas usó" }}.</p>
            <template v-if="!current">
              <section v-if="assistants.length" class="mt-8 text-left" aria-labelledby="as"><h2 id="as" class="mb-2 font-medium">Asistentes</h2>
                <AssistantPicker :list="assistants" :selected="assistant?.id" @choose="choose" /></section>
              <section class="mt-6 text-left" aria-labelledby="ts"><h2 id="ts" class="mb-2 font-medium">Plantillas</h2>
                <div class="flex flex-wrap gap-2">
                  <button v-for="t in templates.slice(0, 6)" :key="t.id" type="button" class="btn" :title="t.description" @click="templating = t.id">{{ t.title }}</button>
                  <button type="button" class="link" @click="templating = ''">{{ templates.length ? "Ver todas" : "Crear una plantilla" }}</button>
                </div></section>
            </template>
          </div>
          <article v-for="(m, i) in messages" :key="m.id" :aria-label="m.role !== 'user' ? 'Asistente' : m.user_id === me?.userId ? 'Tú' : m.author">
            <div v-if="m.role === 'user'" class="ml-auto w-fit max-w-[85%]" :class="{ '!w-full': editing === m.id }">
              <form v-if="editing === m.id" class="space-y-2" @submit.prevent="saveEdit(m)">
                <textarea v-model="editText" v-focus class="field" rows="4" aria-label="Editar mensaje" />
                <div class="flex justify-end gap-2"><button type="button" class="btn" @click="editing = ''">Cancelar</button><button class="btn btn-main" :disabled="sending">Enviar cambio</button></div>
              </form>
              <template v-else>
                <div v-if="conversation?.shared" class="mb-1 text-right text-xs text-muted">{{ m.user_id === me?.userId ? "Tú" : m.author }}</div>
                <ul v-if="m.files?.length" class="mb-1.5 flex flex-wrap justify-end gap-1.5" aria-label="Archivos adjuntos">
                  <li v-for="f in m.files" :key="f.id">
                    <span v-if="f.deleted" class="card block max-w-60 truncate px-3 py-1.5 text-sm text-muted" :title="f.name">{{ f.name }} (eliminado)</span>
                    <a v-else :href="`/api/files/${f.id}`" target="_blank" rel="noopener" class="card block overflow-hidden text-sm hover:border-accent" :title="f.name">
                      <img v-if="f.kind === 'image'" :src="`/api/files/${f.id}`" :alt="f.name" class="max-h-40 max-w-60 object-contain" />
                      <span v-else class="block max-w-60 truncate px-3 py-1.5">{{ f.name }} <span class="text-muted">{{ size(f.size_bytes) }}</span></span>
                    </a>
                  </li>
                </ul>
                <div class="rounded-lg bg-soft px-4 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.content }}</div>
                <div v-if="m.user_id === me?.userId" class="mt-1 text-right"><button class="link" :disabled="!!live" @click="editing = m.id; editText = m.content">Editar</button></div>
              </template>
            </div>
            <div v-else>
              <figure v-for="f in m.files" :key="f.id" class="mb-2 w-fit max-w-full">
                <p v-if="f.deleted" class="text-sm text-muted">Imagen eliminada de la biblioteca.</p>
                <template v-else>
                <a :href="`/api/files/${f.id}`" target="_blank" rel="noopener"><img :src="`/api/files/${f.id}`" :alt="f.name" @load="i === messages.length - 1 && toBottom()" class="max-h-[70vh] max-w-full rounded-lg border border-line" /></a>
                <figcaption class="mt-1 flex flex-wrap gap-1"><a class="link" :href="`/api/files/${f.id}`" :download="f.name">Descargar</a><button v-if="imageModel" type="button" class="link" :disabled="!!live" @click="modify(f)">Modificar</button></figcaption>
                </template>
              </figure>
              <Steps v-if="m.steps?.length" :steps="m.steps" :live="m.status === 'streaming'" />
              <div v-if="m.content" class="prose" @click="fileAction($event, m)" v-html="toHtml(m.content, m.status !== 'streaming')" />
              <p v-else-if="m.status === 'streaming' && !m.steps?.length" class="text-muted">{{ isImage(m.model_id) ? "Creando la imagen…" : "Pensando…" }}</p>
              <p v-if="m.status === 'error'" class="error mt-2" role="alert">{{ m.error }}</p>
              <p v-if="m.status === 'stopped'" class="mt-2 text-sm text-muted">Respuesta detenida.</p>
              <div v-if="m.status !== 'streaming'" class="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted">
                <button v-if="m.content" class="link" @click="copy(m)">{{ copied === m.id ? "Copiado" : "Copiar" }}</button>
                <ExportMenu v-if="m.content && !live && !m.content.includes('```presentacion')" :source="{ messageId: m.id }" :sheet="/^\s*\|?[\s:|-]*-{2,}[\s:|-]*\|[\s:|-]*$/m.test(m.content)" @fail="error = $event" />
                <button v-if="i === messages.length - 1" class="link" :disabled="sending" @click="send(undefined, m.id, [], isImage(m.model_id))">Regenerar</button>
                <span class="ml-1">{{ modelName(m.model_id) }}</span>
                <span v-if="m.usage_status" :title="root ? tokensOf(m) : undefined">· {{ spent(m) }}</span>
                <span v-if="m.hidden_count" :title="m.hidden">· {{ m.hidden_count === 1 ? "Se ocultó 1 dato personal" : `Se ocultaron ${m.hidden_count} datos personales` }}</span>
              </div>
            </div>
          </article>
        </div>
      </div>
      <form class="mx-auto w-full max-w-3xl px-4 pb-4" @submit.prevent="submit()">
        <p v-if="error" class="error mb-2" role="alert">{{ error }}</p>
        <div v-if="asking" class="card mb-2 space-y-2 !border-accent p-3 text-sm" role="alertdialog" aria-label="Datos personales">
          <p>{{ asking.message }}</p>
          <div class="flex flex-wrap gap-2"><button v-if="asking.canHide" type="button" class="btn btn-main" @click="answer('hide')">Ocultarlos y enviar</button><button type="button" class="btn" @click="answer('send')">Enviar sin ocultar</button><button type="button" class="link" @click="asking = undefined">Cancelar</button></div>
        </div>
        <ul v-if="pending.length" class="mb-2 flex flex-wrap gap-2" aria-label="Archivos por enviar">
          <li v-for="f in pending" :key="f.key" class="card flex max-w-full items-start gap-2 px-3 py-1.5 text-sm" :class="{ '!border-danger': problem(f) }">
            <span class="min-w-0"><span class="block max-w-64 truncate" :title="f.name">{{ f.name }}</span>
              <span v-if="problem(f)" class="error block text-xs">{{ problem(f) }}</span>
              <span v-else class="block text-xs text-muted">{{ f.info ? `${size(f.info.size_bytes)}, unos ${int(f.info.tokens)} tokens${f.info.kind === "pdf" ? ", escaneado" : ""}` : "Procesando…" }}</span>
              <span v-if="f.info && f.info.kind !== 'text' && me?.privacyMode !== 'off'" class="block text-xs text-muted">Los datos personales que contenga no se pueden ocultar.</span></span>
            <button type="button" class="link" :aria-label="`Quitar ${f.name}`" @click="dropFile(f)">Quitar</button>
          </li>
        </ul>
        <div class="card p-2 focus-within:border-accent" :class="{ '!border-accent !bg-soft': dragging }" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="dropped">
          <div v-if="!current && assistant" class="mb-1 flex items-center gap-2 border-b border-line px-2 pb-2 text-sm"><Icon :name="assistant.icon" class="shrink-0 text-accent" /><span class="min-w-0">Asistente: <b class="font-medium">{{ assistant.name }}</b><span class="block text-xs text-muted">{{ assistant.description }}</span></span><button type="button" class="link ml-auto" aria-label="Quitar asistente" @click="choose()">Quitar</button></div>
          <div v-if="!current && assistant?.outputs.length && !draft.trim()" class="flex flex-wrap gap-1.5 px-2 py-1" role="group" aria-label="Entregables"><button v-for="o in assistant.outputs" :key="o" type="button" class="rounded-full border border-line px-2.5 py-0.5 text-sm hover:border-accent hover:bg-soft" @click="useTemplate(`Prepara este entregable: ${o}.\n\nInformación: `)">{{ o }}</button></div>
          <div v-if="deck" class="mb-1 flex flex-wrap items-end gap-3 border-b border-line px-2 pb-2 text-sm">
            <div class="min-w-48 flex-1"><label class="label" for="da">¿Para quién es?</label><input id="da" v-model="deckOptions.audience" class="field" maxlength="80" placeholder="padres de familia, docentes…" /></div>
            <div><label class="label" for="dn">Diapositivas</label><select id="dn" v-model="deckOptions.slides" class="field"><option v-for="n in ['5', '8', '10', '15', '20']" :key="n">{{ n }}</option></select></div>
            <div><label class="label" for="dt">Tono</label><select id="dt" v-model="deckOptions.tone" class="field"><option value="">Automático</option><option v-for="t in ['formal', 'cercano', 'didáctico', 'persuasivo']" :key="t" :value="t">{{ t[0]!.toUpperCase() + t.slice(1) }}</option></select></div>
          </div>
          <textarea ref="box" v-model="draft" rows="1" class="block w-full resize-none bg-transparent px-2 py-1.5 outline-none" :placeholder="deck ? 'Escribe el tema y el contenido, o adjunta los archivos y di qué quieres destacar' : drawing ? 'Describe la imagen que quieres' : 'Escribe un mensaje'" aria-label="Mensaje" @input="grow" @keydown.enter="enter" @paste="paste" />
          <div class="mt-1 flex flex-wrap items-center gap-1">
            <input ref="picker" type="file" multiple class="hidden" :accept="accept" aria-label="Elegir archivos" @change="chosen" />
            <button type="button" class="tool" title="Adjuntar archivos" aria-label="Adjuntar" :disabled="!model" @click="picker?.click()"><Icon name="attach" /></button>
            <button type="button" class="tool" title="Elegir de la biblioteca" aria-label="Biblioteca" :disabled="!model" @click="picking = true"><Icon name="library" /></button>
            <button v-if="chatModels.length" type="button" class="tool" title="Usar una plantilla" aria-label="Plantillas" @click="templating = ''"><Icon name="template" /></button>
            <button v-if="imageModel" type="button" class="tool" title="Crear imagen" aria-label="Crear imagen" :aria-pressed="drawing" :disabled="!chatModels.length" @click="drawing = !drawing; deck = false; box?.focus()"><Icon name="image" /><span v-if="drawing">Imagen</span></button>
            <button v-if="chatModels.length" type="button" class="tool" title="Crear presentación" aria-label="Crear presentación" :aria-pressed="deck" @click="deck = !deck; drawing = false; box?.focus()"><Icon name="slides" /><span v-if="deck">Presentación</span></button>
            <button v-if="chatModels.length && !drawing" type="button" class="tool" aria-label="Internet" :aria-pressed="!!session.me?.webAllowed && !!session.me?.webAccess" :disabled="!session.me?.webAllowed"
              :title="!session.me?.webAllowed ? 'El administrador desactivó la consulta a internet' : `${session.me?.webAccess ? 'Internet activado: el modelo puede' : 'Internet desactivado. Pulsa para que el modelo pueda'} ${session.me?.webSearch ? 'buscar y leer enlaces' : 'leer los enlaces que le des'}.${session.me?.webAccess ? ' Pulsa para desactivarlo.' : ''}`" @click="toggleWeb"><Icon name="globe" /></button>
            <span class="mx-1 h-5 w-px bg-line" />
            <select v-if="drawing" v-model="aspect" class="cursor-pointer rounded-md bg-transparent px-1 py-1 text-sm text-muted hover:bg-soft hover:text-ink" aria-label="Formato de la imagen"><option v-for="(n, k) in ASPECTS" :key="k" :value="k">{{ n }}</option></select>
            <ModelPicker v-else-if="chatModels.length" v-model="modelId" :models="chatModels" class="min-w-0" />
            <select v-if="!drawing && levels.length" v-model="reasoning" class="cursor-pointer rounded-md bg-transparent px-1 py-1 text-sm text-muted hover:bg-soft hover:text-ink" aria-label="Razonamiento" title="Más razonamiento ayuda en problemas difíciles, pero tarda y consume más.">
              <option v-for="l in levels" :key="l" :value="l">Razonamiento {{ levelName[l] }}</option>
            </select>
            <span v-else-if="model?.capabilities.reasoning" class="px-1 text-sm text-muted" title="Este modelo no permite ajustar el razonamiento. Elige otro para cambiarlo.">Razona siempre</span>
            <span v-if="loaded && !models.length" class="text-sm text-muted">No tienes modelos asignados. Consulta al administrador.</span>
            <button v-if="live" type="button" class="tool ml-auto border border-line" title="Detener la respuesta" aria-label="Detener" @click="stop"><Icon name="stop" /></button>
            <button v-else class="btn btn-main ml-auto !px-2" title="Enviar (Enter)" aria-label="Enviar" :disabled="!draft.trim() || sending || waiting || !model || broken"><span v-if="waiting" class="px-1">Procesando…</span><Icon v-else name="send" /></button>
          </div>
        </div>
      </form>
    </section>
    <FilePicker v-if="picking" :max="10 - pending.length" @choose="attach" @close="picking = false; box?.focus()" />
    <Dialog v-if="templating !== undefined" title="Plantillas" @close="templating = undefined; loadStart().catch(fail)"><template #default="{ close }"><div class="min-h-0 overflow-y-auto p-4"><Templates :start="templating" @use="(text: string) => { close(); void useTemplate(text); }" /></div></template></Dialog>
    <ShareDialog v-if="sharing" kind="conversations" :id="sharing.id" :name="sharing.title" @saved="(on: boolean) => { if (conversation && conversation.id === sharing?.id) conversation.shared = on; loadList().catch(fail); }" @close="sharing = undefined" />
    <Preview v-if="preview" :files="preview.files" :index="preview.index" :message-id="preview.messageId" class="w-[45%] max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-full" @close="preview = undefined" />
  </div>
</template>
