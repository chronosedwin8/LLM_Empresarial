<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { api, date, int, modelCost, modelReads, size, usd } from "../api";
import Assistants from "../components/Assistants.vue";
import Privacy from "../components/Privacy.vue";
import Templates from "../components/Templates.vue";
import LimitsForm, { type Limits } from "../components/LimitsForm.vue";
import { useMoney } from "../money";
import { useSession } from "../session";
const me = useSession().me!, money = useMoney(), { root, dollars, unitName } = money;
const tabs = ["Usuarios", "Departamentos", "Modelos", "Asistentes", "Plantillas", "Presupuestos", "Datos personales", "Archivos", "Auditoría"] as const;
const find = ref("");
const plainText = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const shownUsers = computed(() => { const q = plainText(find.value.trim()); return q ? users.value.filter((u) => plainText([u.name, u.email, ...departments.value.filter((d) => u.department_ids.includes(d.id)).map((d) => d.name)].join(" ")).includes(q)) : users.value; });
const tab = ref<(typeof tabs)[number]>("Usuarios");
const error = ref(""), notice = ref("");
const users = ref<any[]>([]), invitations = ref<any[]>([]), departments = ref<any[]>([]), models = ref<any[]>([]), budgets = ref<any[]>([]), logs = ref<any[]>([]);
interface Age { months: number; files: number; bytes: number }
const storage = ref<{ s3: boolean; retention_months: number | null; ages: Age[] }>(), keep = ref<number | null>(6);
const terms = computed(() => [...new Set([1, 3, 6, 12, 24, 36, 60, ...(storage.value?.retention_months ? [storage.value.retention_months] : [])])].sort((a, b) => a - b));
const total = (list: Age[] = []) => ({ files: list.reduce((n, a) => n + a.files, 0), bytes: list.reduce((n, a) => n + a.bytes, 0) });
const stored = computed(() => total(storage.value?.ages));
const expired = computed(() => total(keep.value === null ? [] : storage.value?.ages.filter((a) => a.months >= keep.value!)));
const saveKeep = () => run(async () => { await api("PATCH", "/admin/settings", { fileRetentionMonths: keep.value }); notice.value = "Conservación de archivos guardada."; });
const maxRequest = ref(0), queryUsd = ref(0);
const roles: Record<string, string> = { admin: "Administrador", manager: "Responsable", member: "Miembro" };
/** Root no se asigna desde aquí y solo Root cambia su propia cuenta. */
const locked = (u: any) => u.role === "root" && !root;
const scopes: Record<string, string> = { tenant: "Organización", department: "Departamento", user: "Usuario" };
const actions: Record<string, string> = {
  "auth.login": "Inició sesión", "auth.password": "Cambió su contraseña", "root.set": "Se configuró Root", "auth.invite_accepted": "Aceptó invitación", "invitation.create": "Invitó", "invitation.revoke": "Revocó invitación", "user.update": "Cambió usuario",
  "department.create": "Creó departamento", "department.rename": "Renombró departamento", "department.update": "Cambió departamento", "model.test": "Comprobó modelo", "department.delete": "Eliminó departamento", "model.update": "Cambió modelo",
  "budget.set": "Fijó presupuesto", "budget.delete": "Eliminó presupuesto", "settings.update": "Cambió ajustes", "conversation.delete": "Eliminó conversación",
  "conversation.share": "Cambió con quién comparte una conversación", "file.share": "Cambió con quién comparte un archivo", "file.delete": "Eliminó archivos", "report.create": "Generó un reporte de uso", "assistant.create": "Creó asistente", "assistant.update": "Cambió asistente", "assistant.delete": "Eliminó asistente", "template.publish": "Publicó plantilla", "privacy.hide": "Se ocultaron datos personales", "privacy.send": "Envió datos personales sin ocultar", "privacy.block": "Se bloqueó un mensaje con datos personales", "privacy.update": "Cambió la protección de datos", "template.delete": "Retiró plantilla",
};

async function load() {
  const [u, d, m, st] = await Promise.all([api("GET", "/admin/users"), api("GET", "/admin/departments"), api("GET", "/admin/models"), api("GET", "/admin/settings")]);
  webOrg.value = st.web_allowed; users.value = u.users; invitations.value = u.invitations; departments.value = d; models.value = m;
  if (tab.value === "Presupuestos") { budgets.value = (await api("GET", "/usage")).budgets; maxRequest.value = st.max_request_nano / 1e9; queryUsd.value = st.query_nano / 1e9; }
  if (tab.value === "Archivos") { storage.value = await api("GET", "/admin/storage"); keep.value = storage.value!.retention_months; }
  if (tab.value === "Auditoría") logs.value = await api("GET", "/admin/audit");
}
/** Ejecuta un cambio y siempre recarga, para que los controles reflejen el estado guardado. */
async function run(fn: () => Promise<unknown>) {
  error.value = "";
  try { await fn(); } catch (e) { error.value = (e as Error).message; }
  try { await load(); } catch (e) { error.value ||= (e as Error).message; }
}

const invite = ref({ email: "", role: "member", departmentId: "" }), inviteUrl = ref("");
const sendInvite = () => run(async () => {
  inviteUrl.value = (await api("POST", "/admin/invitations", { ...invite.value, departmentId: invite.value.departmentId || null })).url;
  invite.value = { email: "", role: "member", departmentId: "" };
});
const webOrg = ref(true);
const setWeb = (on: boolean) => run(async () => { await api("PATCH", "/admin/settings", { webAllowed: on }); notice.value = on ? "Consulta a internet permitida." : "Consulta a internet desactivada para toda la organización."; await useSession().load(); });
const patchUser = (id: string, body: object) => run(() => api("PATCH", `/admin/users/${id}`, body));
const managing = ref("");
const enabledModels = computed(() => models.value.filter((m) => m.enabled));
const manage = (id: string) => { managing.value = managing.value === id ? "" : id; notice.value = ""; };
const saveLimits = (path: string, name: string, l: Limits) => run(async () => { await api("PATCH", path, l); managing.value = ""; notice.value = `Límites de ${name} guardados.`; });
const modelNames = (ids: string[]) => enabledModels.value.filter((m) => ids.includes(m.id)).map((m) => m.display_name).join(", ") || "Ninguno";
/** Misma regla que aplica el servidor. null = todos los habilitados. */
function effective(u: any): string[] | null {
  if (u.allowed_models) return u.allowed_models;
  const own = departments.value.filter((d) => u.department_ids.includes(d.id));
  return !own.length || own.some((d) => !d.allowed_models) ? null : own.flatMap((d) => d.allowed_models);
}
const access = (u: any) => { const e = effective(u); return e ? modelNames(e) : "Todos los habilitados"; };
const active = computed(() => users.value.filter((u) => !u.disabled_at));
const reach = (id: string) => active.value.filter((u) => effective(u)?.includes(id) ?? true).length;
const toggleDept = (u: any, id: string, on: boolean) => patchUser(u.id, { departmentIds: on ? [...u.department_ids, id] : u.department_ids.filter((x: string) => x !== id) });
const newDept = ref(""), confirmDept = ref("");
const addDept = () => run(async () => { await api("POST", "/admin/departments", { name: newDept.value }); newDept.value = ""; });
const dropDept = (id: string) => { if (confirmDept.value !== id) confirmDept.value = id; else { confirmDept.value = ""; void run(() => api("DELETE", `/admin/departments/${id}`)); } };
const testing = ref("");
async function onModel(m: any, fn: () => Promise<unknown>) { testing.value = m.id; notice.value = ""; await run(fn); testing.value = ""; }
const patchModel = (m: any, body: object) => onModel(m, () => api("PATCH", `/admin/models/${m.id}`, body));
const testModel = (m: any) => onModel(m, async () => {
  const res = await api("POST", `/admin/models/${m.id}/test`);
  if (!res.ok) throw new Error(`${m.display_name}: ${res.error}`);
  notice.value = `${m.display_name} respondió correctamente.`;
});

const budget = ref({ scope: root ? "tenant" : "department", scopeId: "", period: "month", limit: dollars.value ? 20 : 1000 });
const targets = computed(() => (budget.value.scope === "user" ? users.value.filter((u) => !locked(u)) : departments.value));
watch(() => budget.value.scope, () => { budget.value.scopeId = ""; });
const nano = (v: number) => Math.round(v * 1e9);
const saveBudget = () => run(() => api("PUT", "/admin/budgets", { scope: budget.value.scope, scopeId: budget.value.scopeId || null, period: budget.value.period, limitNano: money.fromInput(budget.value.limit) }));
const saveMax = () => run(async () => { await api("PATCH", "/admin/settings", { maxRequestNano: nano(maxRequest.value) }); notice.value = "Límite guardado."; });
const saveQuery = () => run(async () => { await api("PATCH", "/admin/settings", { queryNano: nano(queryUsd.value) }); me.queryNano = nano(queryUsd.value); notice.value = "Valor de la consulta guardado."; });
const targetName = (b: any) => (b.scope === "tenant" ? me.org : (b.scope === "user" ? users.value : departments.value).find((x) => x.id === b.scope_id)?.name ?? "");
const val = (e: Event) => (e.target as HTMLInputElement).value;
const checked = (e: Event) => (e.target as HTMLInputElement).checked;
watch(tab, () => { notice.value = ""; managing.value = ""; void run(async () => {}); }, { immediate: true });
</script>
<template>
  <div class="h-full overflow-y-auto"><div class="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
    <h1 class="text-2xl font-bold">Administración</h1>
    <div class="flex flex-wrap gap-1 border-b border-line" role="tablist">
      <button v-for="t in tabs" :key="t" role="tab" :aria-selected="tab === t" class="-mb-px border-b-2 px-3 py-2 text-sm" :class="tab === t ? 'border-accent font-medium' : 'border-transparent text-muted hover:text-ink'" @click="tab = t">{{ t }}</button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="text-sm text-muted" role="status">{{ notice }}</p>

    <template v-if="tab === 'Usuarios'">
      <form class="card flex flex-wrap items-end gap-3 p-4" @submit.prevent="sendInvite">
        <div class="min-w-56 flex-1"><label class="label" for="inv">Invitar por correo</label><input id="inv" v-model="invite.email" class="field" type="email" required /></div>
        <div><label class="label" for="invr">Rol</label><select id="invr" v-model="invite.role" class="field"><option v-for="(n, r) in roles" :key="r" :value="r">{{ n }}</option></select></div>
        <div><label class="label" for="invd">Departamento</label><select id="invd" v-model="invite.departmentId" class="field"><option value="">Ninguno</option><option v-for="d in departments" :key="d.id" :value="d.id">{{ d.name }}</option></select></div>
        <button class="btn btn-main !py-2">Crear invitación</button>
        <p v-if="inviteUrl" class="w-full text-sm">Comparte este enlace, válido 7 días. No se volverá a mostrar:<br /><code class="select-all break-all" data-testid="invite-url">{{ inviteUrl }}</code></p>
      </form>
      <div class="card flex flex-wrap items-center gap-x-4 gap-y-1 p-4"><label class="flex items-center gap-2 font-medium"><input type="checkbox" :checked="webOrg" aria-label="Internet para la organización" @change="setWeb(checked($event))" />Permitir la consulta a internet</label>
        <span class="text-sm text-muted">Los modelos pueden {{ me?.webSearch ? "buscar y leer enlaces" : "leer los enlaces que se les den" }}. Si la desactivas, se apaga para todos. En la columna Internet la decides por persona.</span>
        <span v-if="!me.webSearch" class="w-full text-sm">Falta activar la búsqueda: ejecuta infra/crear-busqueda.sh en AWS CloudShell y copia en .env las líneas que muestra.</span></div>
      <div v-if="users.length > 8" class="flex flex-wrap items-center gap-3"><input v-model="find" class="field !w-72" type="search" aria-label="Buscar usuario" placeholder="Buscar por nombre, correo o departamento" /><span class="text-sm text-muted">{{ shownUsers.length }} de {{ users.length }} usuarios</span></div>
      <div class="card overflow-x-auto"><table class="table"><thead><tr><th>Usuario</th><th>Rol</th><th>Departamentos</th><th class="num">Este mes</th><th>Modelos</th><th>Internet</th><th></th></tr></thead><tbody>
        <template v-for="u in shownUsers" :key="u.id"><tr :class="{ 'opacity-60': u.disabled_at }">
          <td><div>{{ u.name }}</div><div class="text-muted">{{ u.email }}</div></td>
          <td><select class="field !w-auto" :value="u.role" :disabled="u.id === me.userId || u.role === 'root'" :aria-label="`Rol de ${u.name}`" @change="patchUser(u.id, { role: val($event) })"><option v-for="(n, r) in roles" :key="r" :value="r">{{ n }}</option><option v-if="u.role === 'root'" value="root">Root</option></select></td>
          <td><details v-if="departments.length" class="min-w-44"><summary class="cursor-pointer" :aria-label="`Departamentos de ${u.name}`">{{ departments.filter((d) => u.department_ids.includes(d.id)).map((d) => d.name).join(", ") || "Ninguno" }}</summary><div class="mt-2 grid gap-1"><label v-for="d in departments" :key="d.id" class="inline-flex items-center gap-1.5"><input type="checkbox" :checked="u.department_ids.includes(d.id)" :disabled="locked(u)" @change="toggleDept(u, d.id, checked($event))" />{{ d.name }}</label></div></details><span v-else class="text-muted">Crea uno primero</span></td>
          <td class="num whitespace-nowrap">{{ money.show(u.month_spent_nano) }}<div class="text-muted">{{ u.month_limit_nano === null ? "sin límite" : `de ${money.show(u.month_limit_nano)}` }}</div></td>
          <td class="max-w-56">{{ access(u) }}<div class="text-muted">{{ u.allowed_models ? "lista propia" : u.department_ids.length ? "según departamento" : "" }}</div></td>
          <td><input :key="`${u.id}${u.web_allowed}${webOrg}`" type="checkbox" :checked="u.web_allowed" :disabled="!webOrg || locked(u)" :aria-label="`Internet para ${u.name}`" @change="patchUser(u.id, { webAllowed: checked($event) })" /></td>
          <td class="num whitespace-nowrap"><button v-if="!locked(u)" class="link" :aria-expanded="managing === u.id" :aria-label="`Límites de ${u.name}`" @click="manage(u.id)">Límites</button><button v-if="u.id !== me.userId && u.role !== 'root'" class="link" @click="patchUser(u.id, { disabled: !u.disabled_at })">{{ u.disabled_at ? "Reactivar" : "Desactivar" }}</button></td>
        </tr>
        <tr v-if="managing === u.id"><td colspan="7" class="bg-bg">
          <LimitsForm :month-limit-nano="u.month_limit_nano" :allowed-models="u.allowed_models" :models="enabledModels" inherit-label="Según su departamento"
            hint="La lista propia tiene prioridad sobre la del departamento. Sin departamento, puede usar todos los habilitados." @save="saveLimits(`/admin/users/${u.id}`, u.name, $event)" @cancel="managing = ''" /></td></tr></template></tbody></table></div>
      <div v-if="invitations.length" class="card overflow-x-auto"><table class="table"><thead><tr><th>Invitación pendiente</th><th>Rol</th><th>Vence</th><th></th></tr></thead><tbody>
        <tr v-for="i in invitations" :key="i.id"><td>{{ i.email }}</td><td>{{ roles[i.role] }}</td><td>{{ date(i.expires_at) }}</td><td class="num"><button class="link" @click="run(() => api('DELETE', `/admin/invitations/${i.id}`))">Revocar</button></td></tr></tbody></table></div>
    </template>

    <template v-if="tab === 'Departamentos'">
      <form class="card flex items-end gap-3 p-4" @submit.prevent="addDept"><div class="flex-1"><label class="label" for="nd">Nuevo departamento</label><input id="nd" v-model="newDept" class="field" required maxlength="80" /></div><button class="btn btn-main !py-2">Crear</button></form>
      <div class="card overflow-x-auto"><table class="table"><thead><tr><th>Nombre</th><th class="num">Miembros</th><th class="num">Este mes</th><th>Modelos</th><th></th></tr></thead><tbody>
        <template v-for="d in departments" :key="d.id"><tr><td><input class="field" :value="d.name" maxlength="80" :aria-label="`Nombre de ${d.name}`" @change="run(() => api('PATCH', `/admin/departments/${d.id}`, { name: val($event) }))" /></td><td class="num">{{ d.members }}</td>
          <td class="num whitespace-nowrap">{{ money.show(d.month_spent_nano) }}<div class="text-muted">{{ d.month_limit_nano === null ? "sin límite" : `de ${money.show(d.month_limit_nano)}` }}</div></td>
          <td class="max-w-72">{{ d.allowed_models ? modelNames(d.allowed_models) : "Todos los habilitados" }}</td>
          <td class="num whitespace-nowrap"><button class="link" :aria-expanded="managing === d.id" :aria-label="`Límites de ${d.name}`" @click="manage(d.id)">Límites</button><button class="link" :class="{ '!text-danger': confirmDept === d.id }" @click="dropDept(d.id)" @blur="confirmDept = ''">{{ confirmDept === d.id ? "¿Eliminar?" : "Eliminar" }}</button></td></tr>
        <tr v-if="managing === d.id"><td colspan="5" class="bg-bg">
          <LimitsForm :month-limit-nano="d.month_limit_nano" :allowed-models="d.allowed_models" :models="enabledModels" inherit-label="Todos los habilitados"
            hint="Aplica a sus miembros, salvo a quienes tengan lista propia. Quien está en varios departamentos suma los modelos de todos." @save="saveLimits(`/admin/departments/${d.id}`, d.name, $event)" @cancel="managing = ''" /></td></tr></template>
        <tr v-if="!departments.length"><td colspan="5" class="text-muted">Aún no hay departamentos.</td></tr></tbody></table></div>
    </template>

    <p v-if="tab === 'Modelos'" class="text-sm text-muted">Habilitar un modelo lo comprueba primero con un mensaje mínimo, que se cobra como consumo. El de imágenes crea una de prueba{{ dollars ? ", de unos USD 0,03" : "" }}. Quién puede usarlo se define en Usuarios y Departamentos.</p>
    <div v-if="tab === 'Modelos'" class="card overflow-x-auto"><table class="table"><thead><tr><th>Modelo</th><th v-if="dollars">USD por millón (entrada / salida)</th><th>Acceso</th><th>Habilitado</th><th>Predeterminado</th></tr></thead><tbody>
      <tr v-for="m in models" :key="m.id">
        <td><div class="font-medium">{{ m.display_name }}</div><div class="text-muted">{{ m.description }}</div><div class="text-xs text-muted">{{ modelReads(m) }}. {{ modelCost(m.cost_level, money.word.value) }}.</div><div v-if="m.notes" class="mt-1 text-xs text-muted">{{ m.notes }}</div></td>
        <td v-if="dollars" class="tabular-nums"><div v-if="m.capabilities.image_output">Unos {{ usd(m.prices![0]!.output_nano * 1120) }} por imagen</div><div v-for="p in m.capabilities.image_output ? [] : m.prices ?? []" :key="p.min_input_tokens" :title="p.source">{{ (p.input_nano / 1000).toLocaleString("es-CO", { minimumFractionDigits: 2 }) }} / {{ (p.output_nano / 1000).toLocaleString("es-CO", { minimumFractionDigits: 2 }) }}<span v-if="p.min_input_tokens" class="text-muted"> desde {{ p.min_input_tokens.toLocaleString("es-CO") }} tokens</span></div><span v-if="!m.prices" class="text-muted">Sin precio verificado</span></td>
        <td class="max-w-52"><span v-if="testing === m.id" class="text-muted">Comprobando…</span>
          <template v-else><span v-if="m.test_error" class="text-danger">{{ m.test_error }}</span><span v-else>{{ m.tested_at ? "Disponible" : "Sin comprobar" }}</span>
            <button class="link block !px-0" :disabled="!m.prices || !!testing" :aria-label="`Comprobar ${m.display_name}`" @click="testModel(m)">Comprobar</button></template></td>
        <td><input :key="`${m.id}${m.enabled}${testing}`" type="checkbox" :checked="m.enabled" :disabled="!m.prices || m.is_default || !!testing" :aria-label="`Habilitar ${m.display_name}`" @change="patchModel(m, { enabled: checked($event) })" /><div v-if="m.enabled" class="text-xs text-muted">{{ reach(m.id) }} de {{ active.length }} personas</div></td>
        <td><input v-if="!m.capabilities.image_output" :key="`${m.id}${m.is_default}${testing}`" type="radio" name="default" :checked="m.is_default" :disabled="!m.prices || !!testing" :aria-label="`Predeterminar ${m.display_name}`" @change="patchModel(m, { isDefault: true })" /></td>
      </tr></tbody></table></div>

    <div v-if="tab === 'Asistentes'" class="space-y-4"><Assistants :departments="departments" :models="enabledModels.filter((m) => !m.capabilities.image_output)" /></div>
    <div v-if="tab === 'Datos personales'" class="space-y-4"><Privacy /></div>
    <div v-if="tab === 'Plantillas'" class="card p-4"><Templates manage /></div>

    <template v-if="tab === 'Presupuestos'">
      <form class="card flex flex-wrap items-end gap-3 p-4" @submit.prevent="saveBudget">
        <div><label class="label" for="bs">Aplica a</label><select id="bs" v-model="budget.scope" class="field"><template v-for="(n, k) in scopes" :key="k"><option v-if="root || k !== 'tenant'" :value="k">{{ n }}</option></template></select></div>
        <div v-if="budget.scope !== 'tenant'"><label class="label" for="bt">{{ scopes[budget.scope] }}</label><select id="bt" v-model="budget.scopeId" class="field" required><option v-for="t in targets" :key="t.id" :value="t.id">{{ t.name }}</option></select></div>
        <div><label class="label" for="bp">Periodo</label><select id="bp" v-model="budget.period" class="field"><option value="day">Diario</option><option value="month">Mensual</option></select></div>
        <div><label class="label" for="bl">Límite en {{ unitName }}</label><input id="bl" v-model.number="budget.limit" class="field" type="number" min="0" :max="dollars ? 1e6 : 1e8" step="any" required /></div>
        <button class="btn btn-main !py-2">Guardar presupuesto</button>
      </form>
      <div class="card overflow-x-auto"><table class="table"><thead><tr><th>Aplica a</th><th>Periodo</th><th class="num">Usado</th><th class="num">Límite</th><th></th></tr></thead><tbody>
        <tr v-for="b in budgets" :key="b.id"><td>{{ scopes[b.scope] }}: {{ targetName(b) }}</td><td>{{ b.period === "day" ? "Diario" : "Mensual" }}</td><td class="num">{{ money.show(b.spent_nano) }}</td><td class="num">{{ money.show(b.limit_nano) }}</td><td class="num"><button v-if="root || (b.scope !== 'tenant' && !locked(users.find((u) => u.id === b.scope_id) ?? {}))" class="link" @click="run(() => api('DELETE', `/admin/budgets/${b.id}`))">Quitar</button></td></tr>
        <tr v-if="!budgets.length"><td colspan="5" class="text-muted">Sin presupuestos: el consumo no tiene tope mensual ni diario.</td></tr></tbody></table></div>
      <form v-if="root" class="card flex flex-wrap items-end gap-3 p-4" @submit.prevent="saveMax"><div><label class="label" for="mx">Costo máximo por mensaje, en USD</label><input id="mx" v-model.number="maxRequest" class="field" type="number" min="0.0001" max="1000" step="any" required /></div><button class="btn !py-2">Guardar límite</button></form>
      <form v-if="root" class="card flex flex-wrap items-end gap-3 p-4" @submit.prevent="saveQuery"><div><label class="label" for="qv">Valor de una consulta, en USD</label><input id="qv" v-model.number="queryUsd" class="field" type="number" min="0.000001" max="1000" step="any" required /></div><button class="btn !py-2">Guardar valor</button>
        <p class="w-full text-xs text-muted">Solo tú ves dólares; los demás, incluidos los administradores, ven consultas. Cambiar el valor también recalcula lo que ven del consumo anterior.</p></form>
    </template>

    <template v-if="tab === 'Archivos' && storage">
      <form class="card max-w-xl space-y-3 p-4" @submit.prevent="saveKeep">
        <label class="block"><span class="label">Eliminar los archivos con más de</span>
          <select v-model="keep" class="field"><option v-for="n in terms" :key="n" :value="n">{{ n === 1 ? "1 mes" : `${n} meses` }}</option><option :value="null">No eliminar nunca</option></select></label>
        <p class="text-sm text-muted">Cuenta desde que se subió o se creó cada archivo. Se borra el archivo de la biblioteca de su dueño y de los chats que lo usan; los mensajes se conservan.</p>
        <p v-if="expired.files" class="rounded-md bg-warn px-3 py-2 text-sm text-warn-ink">{{ expired.files === 1 ? "1 archivo ya supera" : `${int(expired.files)} archivos ya superan` }} ese plazo ({{ size(expired.bytes) }}). Se eliminará en la próxima hora y no se podrá recuperar.</p>
        <button class="btn btn-main" :disabled="keep === storage.retention_months">Guardar</button>
      </form>
      <p class="text-sm text-muted">{{ stored.files === 1 ? "1 archivo guardado" : `${int(stored.files)} archivos guardados` }}, {{ size(stored.bytes) }}, en {{ storage.s3 ? "Amazon S3" : "el disco de este servidor" }}.</p>
    </template>
    <div v-if="tab === 'Auditoría'" class="card overflow-x-auto"><table class="table"><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>
      <tr v-for="l in logs" :key="l.id"><td class="whitespace-nowrap">{{ date(l.created_at) }}</td><td>{{ l.user_name }}</td><td>{{ actions[l.action] ?? l.action }}</td><td><code class="break-all text-xs text-muted">{{ Object.keys(l.detail).length ? JSON.stringify(l.detail) : "" }}</code></td></tr></tbody></table></div>
  </div></div>
</template>
