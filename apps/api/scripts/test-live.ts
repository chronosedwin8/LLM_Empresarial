// Prueba REAL y facturable de Bedrock: un mensaje corto. Uso: pnpm test:live [id-de-modelo] [off|low|medium|high]
import { readFile } from "node:fs/promises";
import { BedrockConverseAdapter } from "../src/gateway/adapters.ts";
import { costNano, reasoningFor, type Level } from "../src/gateway/types.ts";

const catalog = JSON.parse(await readFile(new URL("../migrations/catalog.json", import.meta.url), "utf8"));
const model = catalog.find((m: { id: string }) => m.id === (process.argv[2] ?? "nova-2-lite"));
if (!model?.prices.length) throw new Error("Modelo desconocido o sin precio");
const adapter = new BedrockConverseAdapter(process.env.AWS_REGION ?? "us-east-2");
try {
  for await (const ev of adapter.stream({
    providerModelId: model.provider_model_id, system: "Responde en español.", maxOutputTokens: 1500, reasoning: reasoningFor(model.capabilities, process.argv[3] as Level | undefined), signal: AbortSignal.timeout(30_000),
    messages: [{ role: "user", content: "Saluda en una sola frase corta." }],
  })) {
    if (ev.type === "delta") process.stdout.write(ev.text);
    if (ev.type === "usage") console.log(`\n${JSON.stringify(ev.usage)}\nCosto: USD ${costNano(model.prices, ev.usage) / 1e9}`);
  }
} catch (e) {
  console.error(`FALLÓ: ${(e as Error).name}: ${(e as Error).message}`);
  process.exitCode = 1;
}
