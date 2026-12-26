import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { checkAnalysis, REPORT_PROMPT } from "../src/report.ts";
import type { ChatRequest, ProviderAdapter } from "../src/gateway/types.ts";
import { extractText, getDocumentProxy } from "unpdf";
import { strFromU8, unzipSync } from "fflate";
import { client, makeApp, makeTenant, msg, type App } from "./helpers.ts";

let app: App;
beforeAll(async () => { app = await makeApp(); });
afterAll(() => app.close());

it("suma por departamento, persona, modelo, día y hora, en la zona horaria de la organización", async () => {
  const t = await makeTenant(["admin", "member", "member"]);
  const other = await makeTenant();
  const api = await client(app, t.users[0]!.email);
  const dept = (await api("POST", "/admin/departments", { name: "Compras" })).body.id;
  await api("PATCH", `/admin/users/${t.users[1]!.id}`, { departmentIds: [dept] });
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL });
  await db.connect();
  const add = async (tenant: string, user: string, department: string | null, model: string, at: string, cost: number, status = "settled") => {
    await db.query("select set_config('app.tenant_id',$1,false)", [tenant]);
    await db.query(`insert into usage_ledger (tenant_id,user_id,department_id,conversation_id,message_id,idempotency_key,model_id,price_effective_from,simulated,status,reserved_nano,cost_nano,input_tokens,output_tokens,duration_ms,created_at)
      values ($1,$2,$3,$4::uuid,$4::uuid,$4::uuid::text,$5,now(),true,$6,0,$7,100,10,2000,$8)`, [tenant, user, department, randomUUID(), model, status, cost, at]);
  };
  const [admin, ana] = [t.users[0]!.id, t.users[1]!.id];
  // 03:00 UTC del día 11 son las 22:00 del día 10 en Bogotá.
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-11T03:00:00Z", 6_000_000);
  await add(t.tenantId, ana, dept, "nova-2-lite", "2026-11-12T15:00:00Z", 3_000_000);
  await add(t.tenantId, admin, null, "nova-2-lite", "2026-11-12T15:30:00Z", 1_000_000);
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-12T16:00:00Z", 0, "released");
  await add(t.tenantId, ana, dept, "nova-pro", "2026-11-08T16:00:00Z", 5_000_000);
  await add(other.tenantId, other.users[0]!.id, null, "nova-pro", "2026-11-12T15:00:00Z", 99_000_000);
  await db.end();

  const get = async (extra = "") => (await api("GET", `/admin/stats?from=2026-11-10&to=2026-11-12${extra}`)).body;
  const s = await get();
  expect(s.total).toMatchObject({ requests: 3, cost_nano: 10_000_000, people: 2, failed: 1, input_tokens: 400 });
  expect(s.previous).toMatchObject({ requests: 1, cost_nano: 5_000_000 });
  expect(s.byDay).toEqual([{ day: "2026-11-10", requests: 1, cost_nano: 6_000_000, people: 1 }, { day: "2026-11-11", requests: 0, cost_nano: 0, people: 0 }, { day: "2026-11-12", requests: 2, cost_nano: 4_000_000, people: 2 }]);
  expect(s.byHour.filter((h: any) => h.requests).map((h: any) => [h.hour, h.requests])).toEqual([[10, 2], [22, 1]]);
  expect(s.byDepartment.map((d: any) => [d.label, d.cost_nano, d.members])).toEqual([["Compras", 9_000_000, 1], ["Sin departamento", 1_000_000, 0]]);
  expect(s.byUser[0]).toMatchObject({ id: ana, departments: "Compras", active_days: 2, requests: 2 });
  expect(s.byModel.map((m: any) => [m.id, m.cost_nano, m.failed, m.duration_ms])).toEqual([["nova-pro", 6_000_000, 1, 2000], ["nova-2-lite", 4_000_000, 0, 2000]]);
  expect(s.idle.map((u: any) => u.id)).toEqual([t.users[2]!.id]);
  for (const list of [s.byDepartment, s.byUser, s.byModel, s.byDay, s.byHour]) expect(list.reduce((n: number, r: any) => n + r.cost_nano, 0)).toBe(s.total.cost_nano);

  expect((await get(`&department=${dept}&model=nova-pro`)).total).toMatchObject({ requests: 1, cost_nano: 6_000_000 });
  expect((await get(`&user=${admin}`)).total.cost_nano).toBe(1_000_000);
  expect((await api("GET", "/admin/stats?from=2026-11-12&to=2026-11-10")).status).toBe(400);
  expect((await api("GET", "/admin/stats?from=2024-01-01&to=2026-11-10")).status).toBe(400);
});

it("el análisis conserva solo frases con cifras que están en los datos", () => {
  const data = "Respuestas: 1.240 (20 %). Compras: 45.", section = (a: string) => `## Resumen ejecutivo\n${a}\n\n## Hallazgos\n- Compras tuvo 45 respuestas en el periodo analizado.\n\n## Recomendaciones\n1. Programar dos sesiones con Compras en las próximas 3 semanas.`;
  const out = checkAnalysis(section("Hubo 1.240 respuestas en la organización durante el mes. El ahorro fue de 350 horas."), data)!;
  expect(out).toContain("1.240 respuestas");
  expect(out).not.toContain("350");
  expect(out).toContain("3 semanas");
  expect(checkAnalysis(section("El ahorro fue de 350 horas."), data)).toBeUndefined(); // una sección quedó vacía
  expect(checkAnalysis("No puedo hacerlo.", data)).toBeUndefined();
});

it("reporte: el administrador recibe todo; el responsable, solo su departamento y sin importes", async () => {
  const calls: ChatRequest[] = [];
  const adapter: ProviderAdapter = { async *stream(r) { calls.push(r); yield { type: "delta", text: r.system === REPORT_PROMPT ? "## Resumen ejecutivo\nCompras concentra el uso de la plataforma en este periodo.\n## Hallazgos\n- Compras es el departamento con mayor uso.\n## Recomendaciones\n- Acompañar a Archivo con una sesión práctica inicial." : "Hola" }; yield { type: "usage", usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 } }; } };
  const own = await makeApp(adapter);
  try {
    const t = await makeTenant(["admin", "manager", "member", "member"]), [admin, lead, ana, luis] = await Promise.all(t.users.map((u) => client(own, u.email)));
    const dept = async (name: string, users: number[]) => { const id = (await admin!("POST", "/admin/departments", { name })).body.id; for (const u of users) await admin!("PATCH", `/admin/users/${t.users[u]!.id}`, { departmentIds: [id] }); return id; };
    const compras = await dept("Compras", [1, 2]), archivo = await dept("Archivo", [3]);
    const names = new pg.Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await names.connect();
    for (const [i, name] of ["Ada Admin", "Rosa Responsable", "Ana Compras", "Luis Archivo"].entries()) { await names.query("select set_config('app.tenant_id',$1,false), set_config('app.user_id',$2,false)", [t.tenantId, t.users[i]!.id]); await names.query("update users set name=$1 where id=$2", [name, t.users[i]!.id]); }
    await names.end();
    const id = (await ana!("POST", "/conversations")).body.id; await ana!("POST", `/conversations/${id}/messages`, msg("Hola")); await own.services.runs.idle();
    const today = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10), body = { from: today, to: today };
    const read = async (api: typeof ana, extra: object = {}) => {
      const r = await api!("POST", "/reports", { ...body, ...extra });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const key = (await api!("GET", `/files/${r.body.id}/text`)).body[0];
      return { ...r.body, text: key.content as string };
    };
    const all = await read(admin, { modelId: "nova-2-lite" });
    expect(all).toMatchObject({ format: "pdf", analyzed: true });
    for (const part of ["Compras concentra el uso", "| Archivo | Sin uso en el periodo |", "Ana Compras", "Luis Archivo", "USD", "Presupuesto del mes"]) expect(all.text).toContain(part);
    const sent = calls.find((c) => c.system === REPORT_PROMPT)!.messages[0]!.content;
    expect(sent).toContain("Compras");
    expect(sent).not.toMatch(/Ana Compras|Luis Archivo|@/);

    const part = await read(lead, { format: "docx" });
    expect(part).toMatchObject({ format: "docx", analyzed: false });
    expect(part.text).toContain("Ana Compras");
    expect(part.text).not.toMatch(/Luis Archivo|Archivo|USD|Presupuesto del mes/);
    expect((await lead!("POST", "/reports", { ...body, department: archivo })).status).toBe(403);
    expect((await lead!("POST", "/reports", { ...body, department: compras })).status).toBe(200);
    expect((await luis!("POST", "/reports", body)).status).toBe(403);
    expect((await admin!("POST", "/reports", { ...body, modelId: "no-existe" })).status).toBe(403);
    // El análisis se cobra, pero no cuenta como respuesta de nadie.
    expect((await admin!("GET", `/admin/stats?from=${today}&to=${today}`)).body.total.requests).toBe(1);

    const cookies = { aiw_session: (await own.inject({ method: "POST", url: "/api/login", payload: { email: t.users[0]!.email, password: "clave-de-prueba-123" } })).cookies[0]!.value };
    const pdf = await own.inject({ url: `/api/files/${all.id}`, cookies });
    expect((await extractText(await getDocumentProxy(new Uint8Array(pdf.rawPayload)), { mergePages: true })).text).toContain("Respuestas por hora".slice(0, 10));
    const word = await read(admin, { format: "docx" }), parts = unzipSync((await own.inject({ url: `/api/files/${word.id}`, cookies })).rawPayload);
    expect(Object.keys(parts).filter((k) => /^word\/charts\/aiw\d+\.xml$/.test(k)).some((k) => strFromU8(parts[k]!).includes("Lunes"))).toBe(true);
    expect(strFromU8(parts["[Content_Types].xml"]!)).toContain("/word/charts/aiw1.xml");
  } finally { await own.close(); }
});
