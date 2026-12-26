import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Services } from "../app.ts";
import { lockTenant, reserve, settle } from "../budget.ts";
import { audit } from "../db.ts";
import { HttpError } from "../errors.ts";
import { exportBlocks } from "../export/index.ts";
import { saveFile } from "../files/library.ts";
import { costNano, estimateTokens, reasoningFor, type Usage } from "../gateway/types.ts";
import { blocksText, checkAnalysis, digest, REPORT_PROMPT, reportBlocks } from "../report.ts";
import { protect, Vault } from "../privacy.ts";
import { gatherStats } from "../stats.ts";
import { modelWithPrices } from "./chat.ts";
import { checkPeriod, period } from "./stats.ts";

const MAX_ANALYSIS = 3_000;
const body = period.extend({ format: z.enum(["pdf", "docx"]).default("pdf"), department: z.uuid().optional(), /** Modelo que redacta el análisis. Sin él, el texto se arma con reglas fijas y no cuesta. */ modelId: z.string().max(100).nullish() });

/** Root y administradores: toda la organización; solo Root con importes. Responsable: solo los departamentos a los que pertenece, en consultas. */
export function reportRoutes(app: FastifyInstance, s: Services) {
  async function analyze(req: FastifyRequest, modelId: string, content: string) {
    const { tenantId, userId, departmentIds, allowedModels } = req.ctx;
    const plan = await s.tx(req, async (db) => {
      const { model, prices } = await modelWithPrices(db, modelId);
      if (!model?.enabled || model.lifecycle === "retired" || !prices.length || model.capabilities.image_output || (allowedModels && !allowedModels.includes(model.id))) throw new HttpError(403, "model_unavailable", "No puedes usar ese modelo para el análisis. Elige otro.");
      const reasoning = reasoningFor(model.capabilities, model.capabilities.reasoning_levels?.[0]), maxOutputTokens = Math.min(model.max_output_tokens, model.capabilities.reasoning || (reasoning && reasoning.level !== "off") ? MAX_ANALYSIS * 3 : MAX_ANALYSIS);
      await lockTenant(db, tenantId);
      const ledgerId = await reserve(db, { tenantId, userId, departmentId: departmentIds[0] ?? null, conversationId: randomUUID(), messageId: randomUUID(), idempotencyKey: randomUUID(), modelId: model.id, prices, simulated: s.simulated, purpose: "summary",
        amountNano: costNano(prices, { inputTokens: estimateTokens(REPORT_PROMPT + content), outputTokens: maxOutputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 }) });
      const vault = new Vault((await db.query("select privacy from tenants where id=$1", [tenantId])).rows[0].privacy, ledgerId, s.brand.institution);
      return { model, prices, ledgerId, vault, reasoning, maxOutputTokens };
    });
    const started = Date.now();
    let text = "", usage: Usage | undefined;
    try {
      for await (const e of protect(s.adapterFor(plan.model.adapter), plan.vault).stream({ providerModelId: plan.model.provider_model_id, system: REPORT_PROMPT, messages: [{ role: "user", content }], maxOutputTokens: plan.maxOutputTokens, reasoning: plan.reasoning, signal: AbortSignal.timeout(90_000) })) {
        if (e.type === "delta") text += e.text;
        if (e.type === "usage") usage = e.usage;
      }
    } catch (err) { req.log.warn({ errName: (err as Error).name }, "el modelo no redactó el análisis del reporte"); }
    const used = usage ?? { inputTokens: text ? estimateTokens(REPORT_PROMPT + content) : 0, outputTokens: estimateTokens(text), cacheReadTokens: 0, cacheWriteTokens: 0 }, charged = !!(usage || text);
    await s.tx(req, (db) => settle(db, plan.ledgerId, { status: charged ? "settled" : "released", usage: used, costNano: charged ? costNano(plan.prices, used) : 0, estimated: charged && !usage, durationMs: Date.now() - started }));
    const checked = checkAnalysis(text, content);
    return checked ? { text: checked, model: plan.model.display_name as string } : undefined;
  }

  app.post("/reports", async (req) => {
    const b = body.parse(req.body), { role, tenantId, userId, departmentIds, name, org, queryNano } = req.ctx, admin = role === "admin" || role === "root";
    if (role === "member") throw new HttpError(403, "forbidden", "Solo el administrador y los responsables pueden generar reportes.");
    checkPeriod(b);
    if (!admin && !departmentIds.length) throw new HttpError(400, "no_department", "No perteneces a ningún departamento. Pide al administrador que te asigne el tuyo.");
    if (!admin && b.department && !departmentIds.includes(b.department)) throw new HttpError(403, "forbidden", "Solo puedes generar el reporte de tus departamentos.");
    const departments = b.department ? [b.department] : admin ? null : departmentIds;
    const stats = await s.tx(req, (db) => gatherStats(db, { from: b.from, to: b.to, tenantId, simulated: s.simulated, queryNano, departments }));
    const scope = departments ? stats.departments.map((d: { label: string }) => d.label).join(", ") : s.brand.info.name || org;
    const base = { stats, from: b.from, to: b.to, org, scope, author: name, money: role === "root" };
    const analysis = b.modelId && stats.total.requests ? await analyze(req, b.modelId, digest(base)) : undefined;
    const blocks = reportBlocks({ ...base, brand: s.brand, analysis }), title = `Reporte de uso ${departments ? `${scope} ` : ""}${b.from} a ${b.to}`.replace(/[^\p{L}\d _-]/gu, " ").replace(/\s+/g, " ").slice(0, 120).trim();
    const content = blocksText(blocks), bytes = await exportBlocks(blocks, b.format, title, s.brand);
    const file = await saveFile(s.files, (fn) => s.tx(req, fn), { tenantId, userId, name: `${title}.${b.format}`, kind: "text", format: b.format, origin: "generated", bytes, content, tokens: estimateTokens(content) + 20 });
    await s.tx(req, (db) => audit(db, req.ctx, "report.create", undefined, { from: b.from, to: b.to, departments: departments?.length ?? "all" }));
    return { ...file, analyzed: !!analysis };
  });
}
