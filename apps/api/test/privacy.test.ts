import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { heldFrom, protect, Vault, type Counts, type Privacy } from "../src/privacy.ts";
import type { ChatRequest } from "../src/gateway/types.ts";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

const on: Privacy = { mode: "hide", off: [], terms: ["Valentina Ríos", "Proyecto Cóndor"] };
const kindsIn = (text: string, privacy = on) => { const c: Counts = {}; new Vault(privacy, "k").mask(text, c); return c; };

it("detecta los datos personales colombianos en su contexto", () => {
  const cases: [string, Counts][] = [
    ["Identificada con cédula de ciudadanía No. 32.654.987 de Barranquilla", { CEDULA: 1 }],
    ["C.C. 72123456", { CEDULA: 1 }], ["cc: 1.045.678.901", { CEDULA: 1 }], ["El documento es 1045678901.", { CEDULA: 1 }],
    ["T.I. 1042345678", { TI: 1 }], ["tarjeta de identidad número 1.042.345.678", { TI: 1 }],
    ["NIT 900.123.456-8", { NIT: 1 }], ["Llámame al 300 123 4567 o al +57 (605) 322 9060", { TELEFONO: 2 }], ["Tel. 3229061 ext 4", { TELEFONO: 1 }],
    ["Escribe a ana.perez+aula@correo.edu.co", { CORREO: 1 }],
    ["Vive en la Carrera 46 # 84 - 27 apto 301", { DIRECCION: 1 }], ["Cll 85B No. 52-10", { DIRECCION: 1 }],
    ["Paga con 4111 1111 1111 1111", { TARJETA: 1 }], ["cuenta de ahorros Bancolombia 123-456789-01", { CUENTA: 1 }],
    ["Fecha de nacimiento: 12/03/2015", { NACIMIENTO: 1 }], ["nacida el 5 de mayo de 2014", { NACIMIENTO: 1 }],
    ["Habló con VALENTINA RIOS sobre el proyecto cóndor", { RESERVADO: 2 }],
    ["Fila\tNombre\tCédula\tCelular\n2\tAna\t45678912\t3011234567\n3\tLuis\t72345678\t6053456789", { CEDULA: 2, TELEFONO: 2 }],
    ["| Estudiante | Documento | Dirección |\n| --- | --- | --- |\n| Ana | 1.042.345.678 | Barrio El Prado, casa 4 |", { CEDULA: 1, DIRECCION: 1 }],
    ["nombre,documento,total\nAna,45678912,2500000", { CEDULA: 1 }],
  ];
  for (const [text, want] of cases) expect(kindsIn(text), text).toEqual(want);
});

it("no confunde precios, años, fechas ni cantidades", () => {
  for (const text of [
    "El presupuesto es de $1.045.678.901 y sube 8 %", "Total 1.045.678.901", "Costó 3.001.234.567 pesos", "USD 44400000", "Año 2026, del 12/03/2026 al 15/04/2026",
    "Fila\tRubro\tValor\n2\tNómina\t1045678901\n3\tObras\t1100000000", "El contrato 4500012345 vence el 30 de junio de 2027", "Hay 3.500.000 habitantes y 12.345.678 votos",
    "ISBN 978-3-16-148410-0", "const id = 'a1b2c3'; // versión 1.0.23.456", "La reunión es a las 10:30 en el salón 204", "4111 1111 1111 1112", "Valentina llegó con Ríos",
    "Artículo 27 de la Ley 1581 de 2012", "Medidas 1920 x 1080, 16:9",
  ]) expect(kindsIn(text), text).toEqual({});
});

it("los códigos son estables, distintos entre conversaciones y reversibles", () => {
  const text = "C.C. 72.123.456, correo ana@x.co. Otra vez: 72123456.";
  const a = new Vault(on, "uno"), b = new Vault(on, "uno"), c = new Vault(on, "dos");
  a.learn(text); b.learn(text); c.learn(text);
  const masked = a.mask(text);
  expect(masked).toMatch(/^C\.C\. \[CEDULA_\w{5}\], correo \[CORREO_\w{5}\]\. Otra vez: \[CEDULA_\w{5}\]\.$/);
  expect(b.mask(text)).toBe(masked);
  expect(c.mask(text)).not.toBe(masked);
  expect(a.mask(masked)).toBe(masked); // ocultar dos veces no cambia nada
  const code = /CEDULA_\w{5}/.exec(masked)![0];
  for (const form of [`[${code}]`, code, `\\[${code}\\]`, `[${code.replace("_", "\\_")}]`, `[${code.toLowerCase()}]`]) expect(a.restore(`x ${form}, y`), form).toBe("x 72.123.456, y");
  expect(a.restore("[CEDULA_ZZZZZ]")).toBe("[CEDULA_ZZZZZ]");
  // Un código seguido de un número no lo arrastra al ocultar de nuevo.
  const pay = a.mask("Cédula 1045678901, salario 2500000");
  expect(a.mask(pay)).toBe(pay);
  expect(new Vault({ ...on, off: ["CORREO"] }, "k").mask("ana@x.co")).toBe("ana@x.co");
  expect(new Vault(on, "k", "NIT. 890.101.812-7").mask("NIT 890101812-7")).toBe("NIT 890101812-7");
});

it("restituye códigos partidos en cualquier punto, sin retener de más", async () => {
  const vault = new Vault(on, "k"), masked = vault.mask("Llama al 3001234567 o a ana@x.co, TI y CORREO aparte.");
  for (let size = 1; size <= 12; size++) {
    let out = "", sent: ChatRequest | undefined;
    const adapter = protect({ async *stream(r) { sent = r; for (let i = 0; i < masked.length; i += size) yield { type: "delta", text: masked.slice(i, i + size) }; yield { type: "truncated" }; } }, vault);
    for await (const e of adapter.stream({ providerModelId: "m", system: "s", messages: [{ role: "user", content: "3001234567" }], maxOutputTokens: 9, signal: new AbortController().signal })) {
      if (e.type === "delta") out += e.text; else expect(out).toBe("Llama al 3001234567 o a ana@x.co, TI y CORREO aparte.");
    }
    expect(JSON.stringify(sent)).not.toContain("3001234567");
  }
  expect(heldFrom("hola mundo")).toBe(10);
  expect(heldFrom("hola [CED")).toBe(5);
});

it("procesa textos grandes con miles de términos en poco tiempo", () => {
  const line = "Ana Gómez\t1045678901\tCarrera 46 # 84 - 27\t3001234567\tana.gomez@correo.co\t2500000\n", text = `Nombre\tCédula\tDirección\tCelular\tCorreo\tValor\n${line.repeat(15_000)}`;
  const vault = new Vault({ ...on, terms: Array.from({ length: 2000 }, (_, i) => `Persona Número ${i}`) }, "k"), started = Date.now();
  vault.learn(text);
  expect(vault.mask(text)).not.toMatch(/1045678901|3001234567|@correo/);
  expect(Date.now() - started).toBeLessThan(8000);
});

let app: App;
const seen: ChatRequest[] = [];
let reply = (r: ChatRequest) => r.messages.at(-1)!.content;
beforeAll(async () => {
  app = await makeApp({ async *stream(r) { seen.push(r); for (const c of reply(r).match(/[^]{1,3}/g) ?? []) yield { type: "delta", text: c }; yield { type: "usage", usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } });
});
beforeEach(() => { seen.length = 0; reply = (r) => r.messages.at(-1)!.content; });
afterAll(() => app.close());
type Api = Awaited<ReturnType<typeof client>>;
const post = async (api: Api, id: string, text: string, extra: object = {}) => {
  const r = await api("POST", `/conversations/${id}/messages`, msg(text, extra));
  const stream = r.status === 200 ? ((await api("GET", `/messages/${r.body.assistantMessageId}/stream`)).body as string) : "";
  await app.services.runs.idle();
  return { ...r, stream };
};
const SECRET = /72\.?123\.?456|ana@x\.co|3001234567/;

it("el proveedor nunca recibe un dato protegido y la persona sí lo ve", async () => {
  const t = await makeTenant(["admin", "member"]), [admin, api] = [await client(app, t.users[0]!.email), await client(app, t.users[1]!.email)];
  const id = (await api("POST", "/conversations")).body.id;
  await post(api, id, "Escribe a ana@x.co, C.C. 72.123.456");
  await post(api, id, "¿Cuál era su documento, 72123456?");
  expect(seen.length).toBe(2);
  expect(JSON.stringify(seen.map((r) => [r.system, r.messages]))).not.toMatch(SECRET);
  expect(seen[1]!.messages[0]!.content).toBe(seen[0]!.messages[0]!.content); // el inicio no cambia: conserva la caché
  expect(seen[1]!.system).toContain("sustituyen datos personales");
  const { messages } = (await api("GET", `/conversations/${id}`)).body;
  expect(messages[1].content).toBe("Escribe a ana@x.co, C.C. 72.123.456");
  expect(messages[1]).toMatchObject({ hidden_count: 2 });
  expect(messages[1].hidden).toMatch(/1 cédula|1 correo/);
  const log = (await admin("GET", "/admin/audit")).body.filter((l: any) => l.action.startsWith("privacy"));
  expect(log.map((l: any) => l.detail)).toContainEqual({ CEDULA: 1, CORREO: 1 });
  expect(JSON.stringify(log)).not.toMatch(SECRET);
});

it("protege los documentos y las instrucciones de un asistente, y los resúmenes", async () => {
  const t = await makeTenant(["admin"]), api = await client(app, t.users[0]!.email);
  const a = (await api("POST", "/admin/assistants", { name: "Guía", instructions: "Si preguntan, el contacto es ana@x.co." })).body.id;
  const id = (await api("POST", "/conversations", { assistantId: a })).body.id;
  const long = "Información general del colegio y sus sedes. ".repeat(500);
  for (let i = 0; i < 4; i++) await post(api, id, `${long} El celular es 3001234567. Parte ${i}`);
  expect(seen.length).toBeGreaterThan(4); // hubo un resumen
  expect(JSON.stringify(seen.map((r) => [r.system, r.messages]))).not.toMatch(SECRET);
  expect(seen.some((r) => r.system.startsWith("Mantienes la memoria"))).toBe(true);
});

it("los modos avisar, bloquear y desactivado hacen lo que dicen", async () => {
  const t = await makeTenant(["admin", "member"]), [admin, api] = [await client(app, t.users[0]!.email), await client(app, t.users[1]!.email)];
  const mode = async (m: string) => expect((await admin("PUT", "/admin/privacy", { mode: m, off: [], terms: ["Valentina Ríos"] })).status).toBe(200);
  const text = "Mi correo es ana@x.co";
  await mode("warn");
  expect((await api("GET", "/me")).body.privacyMode).toBe("warn");
  let id = (await api("POST", "/conversations")).body.id;
  const asked = await post(api, id, text);
  expect([asked.status, asked.body.error.code]).toEqual([409, "personal_data"]);
  expect((await api("GET", `/conversations/${id}`)).body.messages).toEqual([]);
  await post(api, id, text, { personalData: "hide" });
  expect(seen.at(-1)!.messages.at(-1)!.content).not.toContain("ana@x.co");
  await post(api, id, "Mi correo es luis@x.co", { personalData: "send" });
  expect(seen.at(-1)!.messages.at(-1)!.content).toContain("luis@x.co");
  await post(api, id, "¿Y ahora?");
  const all = JSON.stringify(seen.at(-1)!.messages);
  expect(all).toContain("luis@x.co");
  expect(all).not.toContain("ana@x.co");
  // Si la organización endurece la regla, lo ya compartido también se oculta.
  await mode("hide");
  await post(api, id, "¿Sigue?", { personalData: "send" });
  expect(JSON.stringify(seen.at(-1)!.messages)).not.toContain("luis@x.co");

  await mode("block");
  const before = seen.length;
  id = (await api("POST", "/conversations")).body.id;
  expect((await post(api, id, "Habla de valentina rios", { personalData: "send" })).body.error.code).toBe("personal_data_blocked");
  expect(seen.length).toBe(before);
  const log = (await admin("GET", "/admin/audit")).body;
  expect(log.find((l: any) => l.action === "privacy.block").detail).toEqual({ RESERVADO: 1 });
  expect(JSON.stringify(log)).not.toMatch(/valentina|ana@x|luis@x/i);

  await mode("off");
  await post(api, id, text);
  expect(seen.at(-1)!.messages.at(-1)!.content).toContain("ana@x.co");
  expect((await admin("PUT", "/admin/privacy", { mode: "hide", off: [], terms: ['mal"'] })).status).toBe(400);
  expect((await admin("POST", "/admin/privacy/test", { text, privacy: { mode: "hide", off: [], terms: [] } })).body).toMatchObject({ found: "1 correo" });
});
