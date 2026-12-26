import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { age } from "./age.ts";
import { maintain } from "../src/files/library.ts";
import { samplePng } from "../src/gateway/images.ts";
import { client, makeApp, makeTenant, msg, PASSWORD, type App } from "./helpers.ts";

// S3 en miniatura: guarda los objetos en memoria.
const objects = new Map<string, Buffer>();
const s3 = createServer(async (req, res) => {
  const key = decodeURIComponent(new URL(req.url!, "http://x").pathname), body: Buffer[] = [];
  for await (const c of req) body.push(c as Buffer);
  if (req.method === "PUT") { objects.set(key, Buffer.concat(body)); return res.end(); }
  if (req.method === "DELETE") { objects.delete(key); return res.writeHead(204).end(); }
  const found = objects.get(key);
  return found ? res.end(found) : res.writeHead(404).end();
});
let app: App;
beforeAll(async () => {
  await new Promise<void>((ok) => s3.listen(0, "127.0.0.1", ok));
  app = await makeApp(undefined, "simulated", { S3_BUCKET: "pruebas", S3_ENDPOINT: `http://127.0.0.1:${(s3.address() as AddressInfo).port}`, S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "b" });
});
afterAll(async () => { await app.close(); s3.closeAllConnections(); s3.close(); });

async function team(roles: string[]) {
  const t = await makeTenant(roles);
  const people = await Promise.all(t.users.map(async (u) => {
    const api = await client(app, u.email);
    const cookie = (await app.inject({ method: "POST", url: "/api/login", payload: { email: u.email, password: PASSWORD } })).cookies[0]!.value;
    return {
      id: u.id, api,
      upload: async (name: string, payload: Buffer) => (await app.inject({ method: "POST", url: `/api/files?name=${encodeURIComponent(name)}`, cookies: { aiw_session: cookie }, headers: { "content-type": "application/octet-stream" }, payload })).json(),
      send: async (id: string, m: object) => {
        const r = await api("POST", `/conversations/${id}/messages`, m);
        if (r.status === 200) await api("GET", `/messages/${r.body.assistantMessageId}/stream`);
        await app.services.runs.idle();
        return r;
      },
      list: async (q = "") => (await api("GET", `/files?${q}`)).body.files.map((f: any) => f.name) as string[],
    };
  }));
  const admin = people[0]!;
  const dept = async (name: string, ...members: typeof people) => {
    const id = (await admin.api("POST", "/admin/departments", { name })).body.id as string;
    for (const p of members) await admin.api("PATCH", `/admin/users/${p.id}`, { departmentIds: [id] });
    return id;
  };
  return { ...t, people, admin, dept };
}

it("guarda en S3 lo subido y lo generado, por persona y mes, y permite buscar, filtrar y borrar", async () => {
  const { people: [a, b], tenantId } = await team(["admin", "member"]);
  const notes = await a!.upload("acta.txt", Buffer.from("Reunión de transporte"));
  await a!.upload("logo.png", Buffer.from(samplePng(8, 8)));
  const id = (await a!.api("POST", "/conversations")).body.id;
  await a!.send(id, msg("[[web]]", { fileIds: [notes.id] }));
  expect((await a!.list("sort=name"))).toEqual(["acta.txt", "calculo.py", "estilo.css", "logo.png", "saludo.html"]);
  expect(await a!.list("origin=upload&sort=name")).toEqual(["acta.txt", "logo.png"]);
  expect(await a!.list("type=web&sort=name")).toEqual(["estilo.css", "saludo.html"]);
  expect(await a!.list("format=py")).toEqual(["calculo.py"]);
  expect(await a!.list("type=other")).toEqual([]);
  expect(await a!.list("q=TRANSPORTE")).toEqual(["acta.txt"]); // también busca en el contenido
  expect(await b!.list()).toEqual([]);

  const month = new Date().toISOString().slice(0, 7).replace("-", "/");
  const keys = () => [...objects.keys()].filter((k) => k.includes(tenantId));
  expect(keys()).toHaveLength(5);
  expect(keys()).toContain(`/pruebas/organizaciones/${tenantId}/usuarios/${a!.id}/adjuntos/${month}/${notes.id}.txt`);
  expect(keys().filter((k) => k.includes("/generados/"))).toHaveLength(3);

  const html = (await a!.api("GET", "/files?format=html")).body.files[0];
  expect(html).toMatchObject({ origin: "generated", conversation_id: id, own: true });
  expect((await a!.api("GET", `/files/${html.id}/text`)).body.map((f: any) => f.name).sort()).toEqual(["calculo.py", "estilo.css", "saludo.html"]);
  expect((await a!.api("GET", `/files/${html.id}`)).body).toContain("Hola, Colegio");
  expect((await b!.api("GET", `/files/${html.id}/text`)).status).toBe(404);
  // Regenerar tareas no duplica archivos.
  await maintain(app.services.pool, app.services.files, app.services.brand, () => {});
  expect(await a!.list()).toHaveLength(5);

  expect((await a!.api("POST", "/files/delete", { ids: [html.id, notes.id] })).body).toEqual({ deleted: 2 });
  expect(keys()).toHaveLength(3);
  expect(await a!.list("sort=name")).toEqual(["calculo.py", "estilo.css", "logo.png"]);
  expect((await a!.api("GET", `/conversations/${id}`)).status).toBe(200);
});

it("comparte chats y archivos solo dentro del departamento, y ambos pueden usarlos", async () => {
  const { people, admin, dept } = await team(["admin", "member", "member", "member"]);
  const [, ana, luis, eva] = people as [any, any, any, any];
  const compras = await dept("Compras", ana, luis);
  await dept("Finanzas", eva);
  expect((await ana.api("GET", "/colleagues")).body).toMatchObject([{ id: compras, name: "Compras", members: [{ id: luis.id }] }]);
  const doc = await ana.upload("precios.txt", Buffer.from("Resma: 18.000"));
  const id = (await ana.api("POST", "/conversations")).body.id;
  await ana.send(id, msg("[[web]] cotiza", { fileIds: [doc.id] }));
  const see = async (p: any) => (await p.api("GET", `/conversations/${id}`)).status;
  expect([await see(luis), await see(eva), await see(admin)]).toEqual([404, 404, 404]);

  const share = (body: object, kind = "conversations", target = id, who = ana) => who.api("PUT", `/${kind}/${target}/shares`, body);
  expect((await share({ departments: [], users: [eva.id] })).status).toBe(400);
  expect((await share({ departments: [], users: [luis.id] })).status).toBe(200);
  expect((await ana.api("GET", `/conversations/${id}/shares`)).body).toEqual({ departments: [], users: [luis.id] });
  expect([await see(luis), await see(eva)]).toEqual([200, 404]);
  expect((await luis.api("GET", "/conversations")).body).toMatchObject([{ id, own: false, shared: true, owner: "member" }]);

  // Quien recibe continúa el chat con su propio consumo y usa los archivos y creaciones.
  expect((await luis.send(id, msg("¿y las carpetas?"))).status).toBe(200);
  const c = (await ana.api("GET", `/conversations/${id}`)).body;
  expect(c.messages.map((m: any) => m.user_id)).toEqual([ana.id, ana.id, luis.id, luis.id]);
  expect((await luis.api("GET", "/usage")).body.total.requests).toBe(1);
  expect((await ana.api("GET", "/usage")).body.total.requests).toBe(1);
  expect((await luis.list("scope=shared&sort=name"))).toEqual(["calculo.py", "estilo.css", "precios.txt", "saludo.html"]);
  const own = (await luis.api("POST", "/conversations")).body.id;
  expect((await luis.send(own, msg("usa esto", { fileIds: [doc.id] }))).status).toBe(200);

  // Pero no administra lo ajeno.
  expect((await luis.send(id, msg("cambio", { replaceMessageId: c.messages[0].id }))).status).toBe(403);
  expect((await luis.api("DELETE", `/conversations/${id}`)).status).toBe(404);
  expect((await luis.api("PATCH", `/conversations/${id}`, { title: "x" })).status).toBe(404);
  expect((await share({ departments: [compras], users: [] }, "conversations", id, luis)).status).toBe(404);
  expect((await luis.api("POST", "/files/delete", { ids: [doc.id] })).status).toBe(404);

  // Un archivo suelto con todo el departamento.
  const plan = await ana.upload("plan.txt", Buffer.from("plan"));
  expect((await luis.api("GET", `/files/${plan.id}`)).status).toBe(404);
  expect((await share({ departments: [compras], users: [] }, "files", plan.id)).status).toBe(200);
  expect((await luis.api("GET", `/files/${plan.id}`)).status).toBe(200);
  expect((await eva.api("GET", `/files/${plan.id}`)).status).toBe(404);
  // Al salir del departamento se pierde el acceso a ambas cosas.
  await admin.api("PATCH", `/admin/users/${luis.id}`, { departmentIds: [] });
  expect([await see(luis), (await luis.api("GET", `/files/${plan.id}`)).status]).toEqual([404, 404]);
  await admin.api("PATCH", `/admin/users/${luis.id}`, { departmentIds: [compras] });
  expect(await see(luis)).toBe(200);
  expect((await share({ departments: [], users: [] })).status).toBe(200);
  expect(await see(luis)).toBe(404);
});

it("elimina lo vencido según la política del administrador", async () => {
  const { people: [admin, user], tenantId } = await team(["admin", "member"]);
  const [old, recent] = [await user!.upload("viejo.txt", Buffer.from("a")), await user!.upload("nuevo.txt", Buffer.from("b"))];
  await age(tenantId, user!.id, old.id, 7);
  const run = () => maintain(app.services.pool, app.services.files, app.services.brand, (e) => { throw e; });
  expect((await admin!.api("GET", "/admin/settings")).body.file_retention_months).toBe(6);
  expect((await admin!.api("GET", "/admin/storage")).body).toMatchObject({ s3: true, retention_months: 6, ages: [{ months: 0, files: 1, bytes: 1 }, { months: 7, files: 1, bytes: 1 }] });
  expect((await user!.api("PATCH", "/admin/settings", { fileRetentionMonths: 1 })).status).toBe(403);
  await admin!.api("PATCH", "/admin/settings", { fileRetentionMonths: null });
  await run();
  expect(await user!.list("sort=name")).toEqual(["nuevo.txt", "viejo.txt"]);
  await admin!.api("PATCH", "/admin/settings", { fileRetentionMonths: 6 });
  expect((await user!.api("GET", "/files?q=nuevo")).body.files[0].expires_at).toBeTruthy();
  await run();
  expect(await user!.list()).toEqual(["nuevo.txt"]);
  expect([...objects.keys()].filter((k) => k.includes(tenantId)).map((k) => k.includes(recent.id))).toEqual([true]);
});
