import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { makeTenant, PASSWORD } from "../../api/test/helpers.ts";

const shots = process.env.SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
async function login(page: Page, email: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "¿En qué trabajamos?" })).toBeVisible();
}
const compose = async (page: Page, text: string) => { await page.getByLabel("Mensaje").fill(text); await page.keyboard.press("Enter"); };

test.beforeEach(({ page }) => {
  page.on("pageerror", (e) => { throw e; });
  page.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d|Content Security Policy/.test(m.text())) throw new Error(m.text()); });
});

test("chat: streaming, recarga a mitad, detener, editar, regenerar y organizar", async ({ page }) => {
  const t = await makeTenant();
  await login(page, t.users[0]!.email);
  await compose(page, "Hola <img src=x onerror=alert(1)> [[lento]]");
  await expect(page.getByRole("button", { name: "Detener" })).toBeVisible();
  await expect(page.locator(".prose")).toContainText("palabra");
  await page.reload();
  await expect(page.locator(".prose")).toContainText("palabra");
  expect(await page.locator(".prose img").count()).toBe(0);
  await page.getByRole("button", { name: "Detener" }).click();
  await expect(page.getByText("Respuesta detenida.")).toBeVisible();
  await page.getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Editar mensaje").fill("Resume el informe");
  await page.getByRole("button", { name: "Enviar cambio" }).click();
  await expect(page.getByText(/USD 0,0\d+ \(simulado\)/)).toBeVisible();
  await expect(page.locator("article")).toHaveCount(2);
  await shot(page, "chat");
  await page.getByRole("button", { name: "Regenerar" }).click();
  await expect(page.getByRole("button", { name: "Detener" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Regenerar" })).toBeVisible();
  await page.getByRole("button", { name: "Renombrar" }).click();
  await page.getByLabel("Nuevo título").fill("Informe anual");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Informe anual" })).toBeVisible();
  await page.getByRole("button", { name: "Archivar" }).click();
  await expect(page.getByText("Aún no hay conversaciones.")).toBeVisible();
  await page.getByLabel("Ver archivadas").check();
  await page.getByRole("button", { name: "Eliminar" }).click();
  await page.getByRole("button", { name: "¿Eliminar?" }).click();
  await expect(page.getByText("No hay archivadas.")).toBeVisible();
});

test("administrador invita, la persona entra y agota su presupuesto", async ({ page, browser }) => {
  const t = await makeTenant();
  await login(page, t.users[0]!.email);
  await page.getByRole("link", { name: "Administración" }).click();
  await page.getByRole("tab", { name: "Departamentos" }).click();
  await page.getByLabel("Nuevo departamento").fill("Finanzas");
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByLabel("Nombre de Finanzas")).toBeVisible();
  await page.getByRole("tab", { name: "Usuarios" }).click();
  const email = `ana-${t.tenantId}@prueba.local`;
  await page.getByLabel("Invitar por correo").fill(email);
  await page.getByLabel("Departamento", { exact: true }).selectOption({ label: "Finanzas" });
  await page.getByRole("button", { name: "Crear invitación" }).click();
  const url = await page.getByTestId("invite-url").innerText();

  const other = await (await browser.newContext()).newPage();
  await other.goto(url);
  await other.getByLabel("Nombre").fill("Ana");
  await other.getByLabel("Contraseña").fill(PASSWORD);
  await other.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(other.getByRole("link", { name: "Administración" })).toHaveCount(0);
  await compose(other, "Primera consulta");
  await expect(other.getByText(/consultas \(simulado\)/)).toBeVisible();
  await expect(other.getByRole("link", { name: "Estadísticas" })).toHaveCount(0);

  await page.getByRole("tab", { name: "Modelos" }).click();
  await page.getByLabel("Habilitar GPT-6.2 Sol").click();
  await expect(page.getByLabel("Habilitar GPT-6.2 Sol")).toBeChecked();
  await shot(page, "modelos");
  await page.getByRole("tab", { name: "Presupuestos" }).click();
  await page.getByLabel("Aplica a").selectOption("user");
  await page.getByLabel("Usuario", { exact: true }).selectOption({ label: "Ana" });
  await page.getByLabel("Límite en USD").fill("0.01");
  await page.getByRole("button", { name: "Guardar presupuesto" }).click();
  await expect(page.getByRole("cell", { name: "Usuario: Ana" })).toBeVisible();

  await other.reload();
  await other.getByRole("button", { name: /^Modelo:/ }).click();
  await shot(other, "selector");
  await other.getByRole("radio", { name: "GPT-6.2 Sol" }).click();
  await expect(other.getByRole("button", { name: "Modelo: GPT-6.2 Sol" })).toBeVisible();
  await compose(other, "Segunda consulta");
  await expect(other.getByRole("alert")).toContainText("Se alcanzó el presupuesto mensual de tu usuario.");
  await expect(other.getByLabel("Mensaje")).toHaveValue("Segunda consulta");

  await other.getByRole("link", { name: "Consumo" }).click();
  await expect(other.getByText(/de 2 consultas/)).toBeVisible();
  expect(await other.locator("body").innerText()).not.toMatch(/USD|token/i);
  await shot(other, "consumo-usuario");
  await other.goto("/estadisticas");
  await expect(other).toHaveURL(/\/c$/);

  await page.getByRole("link", { name: "Consumo" }).click();
  await expect(page.getByRole("cell", { name: "Ana" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Finanzas" })).toBeVisible();
  await expect(page.locator('nav .font-bold')).toHaveText(["Consumo"]);
  await shot(page, "consumo");
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Auditoría" }).click();
  await expect(page.getByRole("cell", { name: "Aceptó invitación" })).toBeVisible();
});

test("móvil en tema oscuro: menú y ausencia de desborde", async ({ browser }) => {
  const t = await makeTenant();
  const page = await (await browser.newContext({ viewport: { width: 375, height: 720 }, colorScheme: "dark" })).newPage();
  await login(page, t.users[0]!.email);
  await compose(page, "Hola desde el móvil");
  await expect(page.getByText(/\(simulado\)/)).toBeVisible();
  await shot(page, "movil");
  await page.getByRole("button", { name: /^Modelo:/ }).click();
  await expect(page.getByText("Propósito general: correos")).toBeInViewport();
  await shot(page, "movil-modelos");
  await page.getByRole("heading").first().or(page.locator("article").first()).click({ position: { x: 2, y: 2 }, force: true });
  await expect(page.getByRole("radio")).toHaveCount(0);
  await page.getByRole("button", { name: "Conversaciones" }).click();
  await expect(page.getByRole("link", { name: "Hola desde el móvil" })).toBeVisible();
  for (const path of ["/c", "/biblioteca", "/consumo", "/estadisticas", "/admin"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
  }
});

test("adjuntar archivos y limitar a una persona desde administración", async ({ page, browser }) => {
  const t = await makeTenant(["root", "member"]);
  await login(page, t.users[0]!.email);
  await page.getByLabel("Elegir archivos").setInputFiles([
    { name: "gastos.csv", mimeType: "text/csv", buffer: Buffer.from("area;valor\nPreescolar;1500") },
    { name: "logo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") },
    { name: "viejo.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from("x") },
  ]);
  await expect(page.getByText("Guárdalo como .xlsx")).toBeVisible();
  await page.getByLabel("Mensaje").fill("Analiza los gastos");
  await expect(page.getByRole("button", { name: "Enviar" })).toBeDisabled();
  await page.getByRole("button", { name: "Quitar viejo.xls" }).click();
  await shot(page, "adjuntos");
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.locator(".prose")).toContainText("1 imagen(es) o PDF");
  await expect(page.getByRole("list", { name: "Archivos adjuntos" }).getByRole("link")).toHaveCount(2);
  await expect.poll(() => page.getByAltText("logo.png").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);

  await page.goto("/admin");
  await page.getByRole("tab", { name: "Modelos" }).click();
  await page.getByLabel("Habilitar GPT-6.2 Sol").click();
  await expect(page.getByLabel("Habilitar GPT-6.2 Sol")).toBeChecked();
  await page.getByRole("tab", { name: "Usuarios" }).click();
  await page.getByRole("button", { name: "Límites de member" }).click();
  await page.getByLabel("Limitar").check();
  await page.getByLabel("Límite mensual en USD").fill("0.01");
  await page.getByLabel("Solo estos").check();
  await page.getByRole("checkbox", { name: "Amazon Nova 2 Lite" }).uncheck();
  await shot(page, "limites");
  await page.getByRole("button", { name: "Guardar límites" }).click();
  await expect(page.getByText("Límites de member guardados.")).toBeVisible();
  await expect(page.getByRole("row", { name: /member@|member / }).getByText("de USD 0,01")).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await login(other, t.users[1]!.email);
  await other.getByRole("button", { name: "Modelo: GPT-6.2 Sol" }).click();
  await expect(other.getByRole("radio")).toHaveCount(1);
  await expect(other.getByText(/Consumo (bajo|medio|alto)/)).toBeVisible();
  await other.keyboard.press("Escape");
  await expect(other.getByRole("radio")).toHaveCount(0);
  await compose(other, "Hola");
  await expect(other.getByRole("alert")).toContainText("presupuesto mensual de tu usuario");
});

test("los modelos de un departamento llegan a sus miembros", async ({ page, browser }) => {
  const t = await makeTenant(["root", "member"]);
  await login(page, t.users[0]!.email);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Modelos" }).click();
  await page.getByRole("button", { name: "Comprobar Mistral Large 3" }).click();
  await expect(page.getByText("Mistral Large 3 respondió correctamente.")).toBeVisible();
  await page.getByLabel("Habilitar Mistral Large 3").click();
  await expect(page.getByLabel("Habilitar Mistral Large 3")).toBeChecked();
  await page.getByRole("tab", { name: "Departamentos" }).click();
  await page.getByLabel("Nuevo departamento").fill("Admisiones");
  await page.getByRole("button", { name: "Crear" }).click();
  await page.getByRole("button", { name: "Límites de Admisiones" }).click();
  await page.getByLabel("Solo estos").check();
  await page.getByRole("checkbox", { name: "Amazon Nova 2 Lite" }).uncheck();
  await shot(page, "departamentos");
  await page.getByRole("button", { name: "Guardar límites" }).click();
  await expect(page.getByRole("cell", { name: "Mistral Large 3" })).toBeVisible();
  await page.getByRole("tab", { name: "Usuarios" }).click();
  await page.getByLabel("Departamentos de member").click();
  await page.getByRole("row", { name: /member / }).getByLabel("Admisiones").click();
  await expect(page.getByText("según departamento")).toBeVisible();
  await page.getByRole("tab", { name: "Modelos" }).click();
  await expect(page.getByText("1 de 2 personas")).toBeVisible();
  await shot(page, "modelos2");
  const other = await (await browser.newContext()).newPage();
  await login(other, t.users[1]!.email);
  await other.getByRole("button", { name: "Modelo: Mistral Large 3" }).click();
  await expect(other.getByRole("radio")).toHaveCount(1);
  await expect(other.getByText(/Consumo (bajo|medio|alto)/)).toBeVisible();
  await other.keyboard.press("Escape");
  await expect(other.getByRole("radio")).toHaveCount(0);
});

test("creaciones: ver una página aislada, su código y descargar archivos", async ({ page }) => {
  const t = await makeTenant(["member"]);
  await login(page, t.users[0]!.email);
  await compose(page, "Haz una página [[web]]");
  await page.getByRole("button", { name: "Ver saludo.html" }).click();
  const frame = page.frameLocator("iframe");
  // El CSS de otro bloque se incorpora a la página.
  await expect(frame.getByRole("heading", { name: "Hola, Colegio" })).toHaveCSS("color", "rgb(15, 92, 92)");
  await frame.getByRole("button", { name: "Probar" }).click();
  await expect(frame.getByRole("heading", { name: "Cambió" })).toBeVisible();
  await shot(page, "creacion");
  const inner = page.frames().find((f) => f !== page.mainFrame())!;
  expect(await inner.evaluate(() => { try { return document.cookie + parent.document.title; } catch { return "aislada"; } })).toBe("aislada");
  expect(await inner.evaluate(() => fetch("http://localhost:3100/api/me").then(() => "salió", () => "bloqueada")).catch(() => "bloqueada")).toBe("bloqueada");
  await page.getByRole("button", { name: "Código" }).click();
  await expect(page.getByRole("complementary", { name: "Vista de saludo.html" }).locator("pre")).toContainText("<!doctype html>");
  await page.getByRole("button", { name: "Cerrar" }).click();
  await expect(page.locator("iframe")).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Descargar calculo.py" }).click()]);
  expect(file.suggestedFilename()).toBe("calculo.py");
  expect(await readFile(await file.path(), "utf8")).toBe("total = 1 + 1\nprint(total)");
  await page.getByRole("link", { name: "Biblioteca" }).click();
  await expect(page.getByLabel("Archivos", { exact: true }).getByRole("listitem")).toHaveCount(3);
  await page.getByRole("button", { name: "Ver saludo.html" }).click();
  await expect(page.frameLocator("iframe").getByRole("heading", { name: "Hola, Colegio" })).toBeVisible();
  await shot(page, "creaciones");
  await page.getByRole("button", { name: "Cerrar" }).click();
  await page.getByRole("button", { name: "Lista" }).click();
  await expect(page.getByRole("row")).toHaveCount(4);
  await page.getByLabel("Extensión").selectOption("py");
  await expect(page.getByRole("row")).toHaveCount(2);
  const [saved] = await Promise.all([page.waitForEvent("download"), (async () => { await page.getByRole("button", { name: "calculo.py" }).click(); await page.getByRole("link", { name: "Descargar" }).click(); })()]);
  expect(saved.suggestedFilename()).toBe("calculo.py");
});

test("estadísticas: filtros, gráfico, medida y archivo para Excel", async ({ page }) => {
  const t = await makeTenant(["root", "member"]);
  await login(page, t.users[0]!.email);
  await compose(page, "Hola");
  await expect(page.getByText(/USD .*\(simulado\)/)).toBeVisible();
  await page.getByRole("link", { name: "Estadísticas" }).click();
  await expect(page.getByText("1 de 2")).toBeVisible();
  await expect(page.getByText("Personas sin uso en el periodo: 1")).toBeVisible();
  await page.getByRole("group", { name: /^Costo por día/ }).focus();
  await expect(page.getByRole("status")).toContainText("USD");
  await page.getByLabel("Mostrar por").selectOption("requests");
  await expect(page.getByRole("heading", { name: "Respuestas por día" })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Descargar por usuario para Excel" }).click()]);
  const csv = await readFile(await file.path(), "utf8");
  expect(csv.startsWith('\uFEFF"usuario";"Último uso"')).toBe(true);
  expect(csv).toMatch(/"root";.*;1;1;0,\d+;0,\d+/);
  await page.getByLabel("Usuario", { exact: true }).selectOption({ label: "member" });
  await expect(page.getByText("Sin consumo en este periodo.").first()).toBeVisible();
});

test("razonamiento: se elige por modelo y se recuerda", async ({ page }) => {
  const t = await makeTenant();
  await login(page, t.users[0]!.email);
  const level = page.getByLabel("Razonamiento");
  await expect(level).toHaveValue("off");
  await expect(level.locator("option")).toHaveText(["Razonamiento apagado", "Razonamiento bajo", "Razonamiento medio"]);
  await level.selectOption("medium");
  const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/messages"));
  await compose(page, "Hola");
  expect((await sent).postDataJSON()).toMatchObject({ modelId: "nova-2-lite", reasoning: "medium" });
  await expect(page.getByText(/\(simulado\)/)).toBeVisible();
  await page.reload();
  await expect(level).toHaveValue("medium");
  await shot(page, "razonamiento");
  await page.request.patch("/api/admin/models/ergo-1-0", { data: { enabled: true }, headers: { origin: "http://localhost:3100" } });
  await page.reload();
  await page.getByRole("button", { name: /^Modelo:/ }).click();
  await page.getByRole("radio", { name: "Amazon Ergo 1.0" }).click();
  await expect(page.getByText("Razona siempre", { exact: true })).toBeVisible();
  await expect(level).toHaveCount(0);
  await shot(page, "razonamiento-ergo");
  await page.setViewportSize({ width: 390, height: 780 });
  await shot(page, "razonamiento-movil");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("imágenes: crear, modificar, seguir conversando y verla en creaciones", async ({ page }) => {
  const t = await makeTenant();
  await login(page, t.users[0]!.email);
  await expect(page.getByRole("button", { name: "Crear imagen" })).toHaveCount(0);
  await page.request.patch("/api/admin/models/gemini-image", { data: { enabled: true }, headers: { origin: "http://localhost:3100" } });
  await page.reload();
  await page.getByRole("button", { name: "Crear imagen" }).click();
  await page.getByLabel("Formato de la imagen").selectOption("16:9");
  await compose(page, "Afiche de la feria de ciencias");
  const picture = page.getByRole("img", { name: "afiche-de-la-feria-de-ciencias.png" });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([640, 360]);
  await shot(page, "imagen");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar" }).click();
  expect((await download).suggestedFilename()).toBe("afiche-de-la-feria-de-ciencias.png");
  await page.getByRole("button", { name: "Modificar" }).click();
  await expect(page.getByLabel("Archivos por enviar").getByText(/KB/)).toBeVisible();
  await compose(page, "Ponle fondo verde");
  await expect(page.getByRole("img", { name: "ponle-fondo-verde.png" })).toBeVisible();
  await page.getByRole("button", { name: "Crear imagen" }).click();
  await expect(page.getByRole("button", { name: /^Modelo:/ })).toBeVisible();
  await compose(page, "Gracias");
  await expect(page.getByText("Respuesta simulada.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("link", { name: "Biblioteca" }).click();
  await page.getByLabel("Tipo").selectOption("image");
  await expect(page.getByLabel("Archivos", { exact: true }).locator("img")).toHaveCount(2);
  await shot(page, "imagenes-creaciones");
  await page.getByRole("link", { name: "Administración" }).click();
  await page.getByRole("tab", { name: "Modelos" }).click();
  await expect(page.getByText("por imagen")).toBeVisible();
});

test("biblioteca: reutilizar, buscar, eliminar y conservar según la política", async ({ page }) => {
  const t = await makeTenant();
  await login(page, t.users[0]!.email);
  await page.getByLabel("Elegir archivos").setInputFiles([
    { name: "gastos.csv", mimeType: "text/csv", buffer: Buffer.from("area;valor\nPreescolar;1500\nBachillerato;2300") },
    { name: "acta.txt", mimeType: "text/plain", buffer: Buffer.from("Acta de la reunión de transporte escolar.") }]);
  await compose(page, "Revisa [[web]]");
  await expect(page.getByRole("button", { name: "Ver saludo.html" })).toBeVisible();
  await page.getByRole("link", { name: "Biblioteca" }).click();
  const items = page.getByLabel("Archivos", { exact: true }).getByRole("listitem");
  await expect(items).toHaveCount(5);
  await shot(page, "biblioteca");
  await page.getByRole("button", { name: "Adjuntados" }).click();
  await expect(items).toHaveCount(2);
  await page.getByLabel("Buscar archivos").fill("transporte");
  await expect(items).toHaveCount(1);
  // De la biblioteca a un chat nuevo.
  await page.getByLabel("Elegir acta.txt").check();
  await page.getByRole("button", { name: "Usar en un chat nuevo" }).click();
  await expect(page.getByLabel("Archivos por enviar")).toContainText("acta.txt");
  await page.getByRole("button", { name: "Quitar acta.txt" }).click();
  // Y desde el chat.
  await page.getByRole("button", { name: "Biblioteca" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tipo").selectOption("sheet");
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await dialog.getByRole("checkbox").check();
  await shot(page, "selector");
  await dialog.getByRole("button", { name: "Adjuntar (1)" }).click();
  await compose(page, "Suma los valores");
  await expect(page.getByLabel("Archivos adjuntos")).toContainText("gastos.csv");
  await expect(page.locator(".prose")).toContainText("Respuesta simulada");

  await page.getByRole("link", { name: "Biblioteca" }).click();
  await expect(items).toHaveCount(5); // quitar acta.txt del mensaje no la borró
  await page.getByLabel("Elegir gastos.csv").check();
  await page.getByRole("button", { name: "Eliminar", exact: true }).click();
  await page.getByRole("button", { name: "¿Eliminar para siempre?" }).click();
  await expect(items).toHaveCount(4);
  await page.goBack();
  await expect(page.getByText("gastos.csv (eliminado)")).toBeVisible();

  await page.getByRole("link", { name: "Administración" }).click();
  await page.getByRole("tab", { name: "Archivos" }).click();
  await expect(page.getByText("4 archivos guardados")).toBeVisible();
  await expect(page.getByLabel("Eliminar los archivos con más de")).toHaveValue("6");
  await page.getByLabel("Eliminar los archivos con más de").selectOption({ label: "12 meses" });
  await shot(page, "conservacion");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Conservación de archivos guardada.")).toBeVisible();
});

test("compartir un chat: ambos lo ven y lo continúan", async ({ page, browser }) => {
  const t = await makeTenant(["root", "member"]);
  await login(page, t.users[0]!.email);
  const headers = { origin: "http://localhost:3100" };
  const dept = (await (await page.request.post("/api/admin/departments", { data: { name: "Compras" }, headers })).json()).id;
  for (const u of t.users) await page.request.patch(`/api/admin/users/${u.id}`, { data: { departmentIds: [dept] }, headers });
  await compose(page, "Cotización [[web]]");
  await expect(page.getByRole("button", { name: "Ver saludo.html" })).toBeVisible();
  await page.getByRole("button", { name: "Compartir" }).click();
  await page.getByRole("dialog").getByLabel("member").check();
  await shot(page, "compartir");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Conversación compartida con tu equipo.")).toBeVisible();

  const mate = await (await browser.newContext()).newPage();
  await login(mate, t.users[1]!.email);
  await mate.getByRole("link", { name: /Cotización/ }).click();
  await expect(mate.getByText("Conversación de root.")).toBeVisible();
  await expect(mate.getByRole("button", { name: "Ver saludo.html" })).toBeVisible();
  await expect(mate.getByRole("button", { name: /^(Compartir|Renombrar|Eliminar|Editar)$/ })).toHaveCount(0);
  await compose(mate, "Agrega carpetas");
  await expect(mate.getByText("Respuesta simulada.")).toBeVisible();
  await shot(mate, "compartido");
  // Quien compartió ve llegar el mensaje sin recargar.
  await expect(page.getByRole("article", { name: "member" })).toContainText("Agrega carpetas", { timeout: 9000 });
  await mate.getByRole("link", { name: "Biblioteca" }).click();
  await mate.getByRole("button", { name: "Compartidos conmigo" }).click();
  await expect(mate.getByLabel("Archivos", { exact: true }).getByRole("listitem")).toHaveCount(3);
});

test("presentaciones: pedirla, presentarla, responder y descargarla sin conexión", async ({ page, browser }) => {
  const t = await makeTenant(["member"]);
  await login(page, t.users[0]!.email);
  await page.getByRole("button", { name: "Crear presentación" }).click();
  await page.getByLabel("¿Para quién es?").fill("docentes");
  await page.getByLabel("Diapositivas").selectOption("5");
  await shot(page, "presentacion-formulario");
  await compose(page, "Uso de la plataforma");
  await expect(page.getByRole("article", { name: "Tú" })).toContainText("Crea una presentación de unas 5 diapositivas para docentes.");
  await expect(page.getByRole("button", { name: "Ver Presentación simulada" })).toBeVisible();
  await page.getByRole("button", { name: "Ver Presentación simulada" }).click();
  const deck = page.frameLocator("iframe");
  await expect(deck.getByRole("heading", { name: "Presentación simulada" })).toBeVisible();
  // El teclado controla la presentación desde que se abre.
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await deck.getByRole("button", { name: "Dos" }).click();
  await expect(deck.getByText("¡Correcto!")).toBeVisible();
  await shot(page, "presentacion");
  const preview = page.getByRole("complementary", { name: "Vista de Presentación simulada.html" });
  const [ppt] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "PowerPoint" }).click()]);
  expect(ppt.suggestedFilename()).toBe("Presentación simulada.pptx");
  const [html] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "Descargar HTML" }).click()]);
  // El archivo descargado funciona solo: sin red y sin la aplicación.
  const context = await browser.newContext({ offline: true, viewport: { width: 1366, height: 768 } }), alone = await context.newPage();
  const requests: string[] = [];
  alone.on("request", (r) => { if (!/^(file|data|about):/.test(r.url())) requests.push(r.url()); });
  const path = test.info().outputPath("deck.html");
  await html.saveAs(path);
  await alone.goto(`file:///${path.replaceAll("\\", "/")}`);
  await alone.keyboard.press("ArrowRight");
  await expect(alone.getByText("Primero")).toBeVisible();
  await expect(alone.getByText("Segundo")).toHaveCSS("opacity", "0");
  await alone.keyboard.press("ArrowRight");
  await expect(alone.getByText("Segundo")).toHaveCSS("opacity", "1");
  const [speaker] = await Promise.all([context.waitForEvent("page"), alone.keyboard.press("n")]);
  await speaker.getByRole("button", { name: "Anterior" }).click();
  await speaker.getByRole("button", { name: "Anterior" }).click();
  await expect(speaker.getByText("Saludar.")).toBeVisible();
  await expect(alone.locator(".frame.on h1")).toHaveText("Presentación simulada");
  await alone.keyboard.press("o");
  await expect(alone.locator(".frame")).toHaveCount(4);
  await alone.locator(".frame").nth(2).click();
  await expect(alone.locator("#count")).toHaveText("3 / 4");
  expect(requests).toEqual([]);
  await context.close();
  await page.bringToFront();
  await page.getByRole("link", { name: "Biblioteca" }).click();
  await page.getByLabel("Tipo").selectOption("slides");
  await expect(page.getByLabel("Archivos", { exact: true }).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Ver Presentación simulada.html" }).click();
  await expect(page.frameLocator("iframe").getByRole("heading", { name: "Presentación simulada" })).toBeVisible();
});

test("reporte de uso: el administrador y el responsable lo generan; los demás no", async ({ page, browser }) => {
  const t = await makeTenant(["root", "manager", "member"]);
  await login(page, t.users[0]!.email);
  await compose(page, "Resume el informe");
  await expect(page.getByRole("button", { name: "Regenerar" })).toBeVisible();
  await page.getByRole("link", { name: "Estadísticas" }).click();
  await page.getByRole("button", { name: "Generar reporte" }).click();
  await page.getByLabel("Periodo del reporte").selectOption("month");
  await page.getByLabel("Formato del reporte").selectOption("docx");
  await shot(page, "reporte");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generar", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^Reporte de uso .*\.docx$/);
  await expect(page.getByText("Reporte listo.")).toBeVisible();
  // El proveedor simulado no redacta un análisis válido: se avisa y se usan reglas fijas.
  await expect(page.getByText("no entregó un análisis confiable")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Biblioteca" }).click();
  await expect(page.getByText(/Reporte de uso .*\.docx/).first()).toBeVisible();

  const lead = await (await browser.newContext()).newPage();
  await login(lead, t.users[1]!.email);
  await lead.goto("/consumo");
  await lead.getByRole("button", { name: "Generar reporte" }).click();
  await expect(lead.getByLabel("Departamento del reporte")).toHaveCount(0);
  await lead.getByRole("button", { name: "Generar", exact: true }).click();
  await expect(lead.getByRole("alert")).toContainText("No perteneces a ningún departamento");
  const person = await (await browser.newContext()).newPage();
  await login(person, t.users[2]!.email);
  await person.goto("/consumo");
  await expect(person.getByRole("heading", { name: "Consumo" })).toBeVisible();
  await expect(person.getByRole("button", { name: "Generar reporte" })).toHaveCount(0);
});

test("Root elige dólares o consultas; un administrador solo ve consultas", async ({ page, browser }) => {
  const t = await makeTenant(["root", "admin", "member"]);
  await login(page, t.users[0]!.email);
  await compose(page, "Hola");
  await expect(page.getByText(/USD .*\(simulado\)/)).toBeVisible();
  await page.getByLabel("Ver el consumo en").selectOption("queries");
  await expect(page.getByText(/consultas? \(simulado\)/)).toBeVisible();
  await page.getByRole("link", { name: "Estadísticas" }).click();
  await expect(page.getByRole("group", { name: /^Consultas por día/ })).toBeVisible();
  await page.getByLabel("Ver el consumo en").selectOption("usd");
  await expect(page.getByRole("group", { name: /^Costo por día/ })).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await login(other, t.users[1]!.email);
  await compose(other, "Hola");
  await expect(other.getByText(/consultas? \(simulado\)/)).toBeVisible();
  const clean = async () => expect(await other.locator("body").innerText()).not.toMatch(/USD|dólar|token/i);
  await clean();
  await other.getByRole("link", { name: "Estadísticas" }).click();
  await expect(other.getByRole("group", { name: /^Consultas por día/ })).toBeVisible();
  await clean(); await shot(other, "admin-estadisticas");
  await other.getByRole("link", { name: "Consumo" }).click();
  await expect(other.getByRole("cell", { name: "root" })).toBeVisible();
  await clean();
  await other.getByRole("link", { name: "Administración" }).click();
  await expect(other.getByLabel("Rol de root")).toBeDisabled();
  await other.getByRole("button", { name: "Límites de member" }).click();
  await other.getByLabel("Limitar").check();
  await other.getByLabel("Límite mensual en consultas").fill("300");
  await other.getByRole("button", { name: "Guardar límites" }).click();
  await expect(other.getByText("de 300 consultas")).toBeVisible();
  await clean(); await shot(other, "admin-usuarios");
  for (const tab of ["Departamentos", "Modelos", "Presupuestos", "Archivos", "Auditoría"]) {
    await other.getByRole("tab", { name: tab }).click();
    await other.waitForTimeout(300);
    await clean(); await shot(other, `admin-${tab.toLowerCase()}`);
  }
  await other.getByRole("button", { name: /^Mi cuenta/ }).click();
  await other.getByLabel("Contraseña actual").fill("equivocada");
  await other.getByLabel("Contraseña nueva", { exact: true }).fill("nueva-clave-larga-1");
  await other.getByLabel("Repite la contraseña nueva").fill("nueva-clave-larga-1");
  await other.getByRole("button", { name: "Cambiar contraseña" }).click();
  await expect(other.getByRole("alert")).toContainText("La contraseña actual no es correcta.");
  await shot(other, "cuenta");
});

test("internet y cálculos: cada persona elige, el administrador permite y se ve lo consultado", async ({ page, browser }) => {
  const t = await makeTenant(["root", "admin", "member"]);
  const mine = await (await browser.newContext()).newPage();
  await login(mine, t.users[2]!.email);
  const net = mine.getByRole("button", { name: "Internet" });
  await expect(net).toHaveAttribute("aria-pressed", "true");
  await mine.getByLabel("Elegir archivos").setInputFiles([{ name: "gastos.csv", mimeType: "text/csv", buffer: Buffer.from("area;valor\nPreescolar;1.500\nPrimaria;2.500\n") }]);
  await mine.getByLabel("Mensaje").fill('¿Cuánto suman? [[usar calcular {"que":"Suma de gastos","consulta":"select sum(valor) as total from gastos"}]] [[usar buscar_en_internet {"consulta":"inflación Colombia"}]] [[usar leer_pagina {"url":"https://ejemplo.com/noticia"}]]');
  await mine.getByRole("button", { name: "Enviar" }).click();
  const summary = mine.getByText("1 cálculo exacto, 1 búsqueda en internet, 1 página leída");
  await summary.click();
  const steps = mine.getByRole("list", { name: "Consultas del modelo" });
  await expect(steps.getByText("Cálculo: Suma de gastos")).toBeVisible();
  await expect(steps.getByRole("link", { name: "Resultado simulado" })).toHaveAttribute("href", "https://ejemplo.com/noticia");
  await steps.getByText("Ver la consulta").click();
  await expect(steps.getByText("select sum(valor)")).toBeVisible();
  await shot(mine, "consultas");
  await mine.reload();
  await expect(summary).toBeVisible();
  await net.click();
  await expect(net).toHaveAttribute("aria-pressed", "false");
  await compose(mine, 'Sin red [[usar buscar_en_internet {"consulta":"algo"}]]');
  await expect(mine.locator("article")).toHaveCount(4);
  await expect(mine.getByRole("button", { name: "Regenerar" })).toBeVisible();
  await expect(mine.getByText(/búsqueda en internet/)).toHaveCount(1);
  await mine.reload();
  await expect(net).toHaveAttribute("aria-pressed", "false");
  await net.click();

  // Un administrador, sin ser Root, decide por persona y para todos.
  await login(page, t.users[1]!.email);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Usuarios" }).click();
  const person = page.getByRole("checkbox", { name: "Internet para member" }), all = page.getByRole("checkbox", { name: "Internet para la organización" });
  await expect(person).toBeChecked();
  await shot(page, "internet-admin");
  await person.click();
  await expect(person).not.toBeChecked();
  await mine.reload();
  await expect(net).toBeDisabled();
  await person.click();
  await expect(person).toBeChecked();
  await all.click();
  await expect(page.getByText("desactivada para toda la organización")).toBeVisible();
  await expect(person).toBeDisabled();
  await page.reload();
  await page.getByRole("tab", { name: "Usuarios" }).click();
  await expect(all).not.toBeChecked();
  await mine.reload();
  await expect(net).toBeDisabled();
  await mine.setViewportSize({ width: 390, height: 844 });
  await mine.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => mine.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(mine, "consultas-movil");
});

test("asistentes y plantillas: crearlos, elegirlos y usarlos", async ({ page, browser }) => {
  const t = await makeTenant(["admin", "member"]);
  await login(page, t.users[0]!.email);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Asistentes" }).click();
  await page.getByRole("button", { name: "Nuevo asistente" }).click();
  await page.getByLabel("Nombre").fill("Guía de admisiones");
  await page.getByLabel("Para qué sirve").fill("Responde dudas de familias nuevas");
  await page.getByLabel("Instrucciones").fill("Responde con amabilidad.");
  await page.getByLabel("Entregables").fill("Guía de matrícula\nCarta de bienvenida");
  await page.getByLabel("Agregar documentos").setInputFiles({ name: "requisitos.txt", mimeType: "text/plain", buffer: Buffer.from("Se pide el registro civil.") });
  await expect(page.getByRole("list", { name: "Documentos del asistente" })).toContainText("requisitos.txt");
  await shot(page, "asistente-form");
  await page.getByRole("button", { name: "Guardar asistente" }).click();
  await expect(page.getByRole("row", { name: /Guía de admisiones.*Toda la organización/ })).toBeVisible();
  await page.getByRole("tab", { name: "Plantillas" }).click();
  await page.getByRole("button", { name: "Nueva plantilla" }).click();
  await page.getByLabel("Título").fill("Circular");
  await page.getByLabel("Texto").fill("Escribe una circular para {{Grado}} sobre {{Tema}}.");
  await shot(page, "plantilla-form");
  await page.getByRole("button", { name: "Guardar plantilla" }).click();
  await expect(page.getByText("Toda la organización")).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await login(other, t.users[1]!.email);
  await other.getByRole("button", { name: "Guía de admisiones" }).hover();
  await expect(other.getByRole("tooltip")).toContainText("Responde dudas de familias nuevas");
  await other.getByRole("button", { name: "Guía de admisiones" }).click();
  await expect(other.getByRole("tooltip")).toHaveCount(0);
  await expect(other.getByText("Asistente: Guía de admisiones")).toBeVisible();
  await other.getByRole("button", { name: "Carta de bienvenida" }).click();
  await expect(other.getByLabel("Mensaje")).toHaveValue("Prepara este entregable: Carta de bienvenida.\n\nInformación: ");
  await other.getByLabel("Mensaje").fill("");
  await other.getByRole("button", { name: "Circular" }).click();
  await other.getByLabel("Grado").fill("quinto");
  await shot(other, "plantilla-usar");
  await other.getByRole("button", { name: "Poner en el mensaje" }).click();
  await expect(other.getByLabel("Mensaje")).toHaveValue("Escribe una circular para quinto sobre [Tema].");
  await shot(other, "inicio");
  await other.getByRole("button", { name: "Enviar" }).click();
  await expect(other.getByRole("button", { name: "Regenerar" })).toBeVisible();
  await expect(other.getByText("Asistente: Guía de admisiones")).toBeVisible();
  await other.getByRole("button", { name: "Plantillas" }).click();
  await other.getByRole("button", { name: "Nueva plantilla" }).click();
  await expect(other.getByLabel("Publicar para otras personas")).toHaveCount(0);
  await other.getByLabel("Título").fill("Correo corto");
  await other.getByLabel("Texto").fill("Responde este correo en tres frases.");
  await other.getByRole("button", { name: "Guardar plantilla" }).click();
  await expect(other.getByRole("list", { name: "Mis plantillas" })).toContainText("Correo corto");
  await shot(other, "plantillas");
  await other.getByRole("button", { name: "Usar Correo corto" }).click();
  await expect(other.getByLabel("Mensaje")).toHaveValue("Responde este correo en tres frases.");
});

test("datos personales: se ocultan, se pregunta o se bloquea según la organización", async ({ page, browser }) => {
  const t = await makeTenant(["admin", "member"]);
  const other = await (await browser.newContext()).newPage();
  await login(other, t.users[1]!.email);
  await compose(other, "Escribe a ana@correo.co, C.C. 72.123.456");
  await expect(other.getByText("Se ocultaron 2 datos personales")).toBeVisible();
  await expect(other.locator(".prose")).toContainText("ana@correo.co, C.C. 72.123.456"); // la simulación repite lo recibido
  await expect(other.locator(".prose")).not.toContainText("[C");
  await shot(other, "privacidad-chat");

  await login(page, t.users[0]!.email);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Datos personales" }).click();
  await page.getByLabel("Probar un texto").fill("Tel. 3001234567 de Marta Lucía");
  await page.getByLabel("Nombres y términos por proteger").fill("Marta Lucia");
  await page.getByRole("button", { name: "Probar" }).click();
  await expect(page.getByText(/Se ocultaría: 1 teléfono y 1 término reservado/)).toBeVisible();
  await shot(page, "privacidad-admin");
  await page.getByRole("radio", { name: /Preguntar/ }).check();
  await page.getByRole("button", { name: "Guardar protección" }).click();
  await expect(page.getByText("Protección guardada.")).toBeVisible();
  await compose(other, "Saluda a marta lucía");
  const ask = other.getByRole("alertdialog", { name: "Datos personales" });
  await expect(ask).toContainText("1 término reservado");
  await shot(other, "privacidad-pregunta");
  await expect(other.getByLabel("Mensaje")).toHaveValue("Saluda a marta lucía");
  await ask.getByRole("button", { name: "Ocultarlos y enviar" }).click();
  await expect(other.getByText("Se ocultó 1 dato personal")).toBeVisible();
  await expect(other.getByLabel("Mensaje")).toHaveValue("");

  await page.getByRole("radio", { name: /Bloquear/ }).check();
  await page.getByRole("button", { name: "Guardar protección" }).click();
  await expect(page.getByText("Protección guardada.")).toBeVisible();
  await compose(other, "Otra vez marta lucía");
  await expect(other.getByRole("alert")).toContainText("no permite enviarlos");
  await page.getByRole("tab", { name: "Auditoría" }).click();
  await expect(page.getByRole("cell", { name: "Se bloqueó un mensaje con datos personales" })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/marta|72\.?123/i);
});
