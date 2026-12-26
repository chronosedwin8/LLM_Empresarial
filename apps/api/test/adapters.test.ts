import { expect, it } from "vitest";
import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { BedrockConverseAdapter, reasoningFields } from "../src/gateway/adapters.ts";

it("envía el razonamiento solo a los modelos que lo definen", async () => {
  const sent: Record<string, unknown>[] = [];
  const client = { send: async (c: { input: Record<string, unknown> }) => { sent.push(c.input); return {}; } } as unknown as BedrockRuntimeClient;
  const adapter = new BedrockConverseAdapter("us-east-2", client);
  const req = { providerModelId: "m", system: "s", messages: [{ role: "user" as const, content: "hola" }], maxOutputTokens: 10, signal: new AbortController().signal };
  for await (const _ of adapter.stream({ ...req, reasoning: { style: "effort", level: "low", min: "off" } }));
  for await (const _ of adapter.stream(req));
  expect(sent[0]!.additionalModelRequestFields).toEqual({ reasoning_effort: "low" });
  expect(sent[1]).not.toHaveProperty("additionalModelRequestFields");
});

it("traduce cada nivel al formato del proveedor", () => {
  const f = (style: string, level: "off" | "low" | "medium" | "high", max = 32_000) => reasoningFields({ style, level, min: "off" }, max);
  expect(f("effort", "off")).toEqual({ reasoning_effort: "none" });
  expect(f("nova", "off")).toEqual({ reasoningConfig: { type: "disabled" } });
  expect(f("nova", "medium")).toEqual({ reasoningConfig: { type: "enabled", maxReasoningEffort: "medium" } });
  expect(f("claude", "off")).toEqual({ thinking: { type: "disabled" } });
  expect(f("claude", "high")).toEqual({ thinking: { type: "adaptive" }, output_config: { effort: "high" } });
  expect(f("claude-budget", "off")).toBeUndefined();
  expect(f("claude-budget", "high")).toEqual({ thinking: { type: "enabled", budget_tokens: 16_000 } });
});
