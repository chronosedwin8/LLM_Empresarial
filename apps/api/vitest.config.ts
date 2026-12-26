import { defineConfig } from "vitest/config";
process.loadEnvFile("../../.env");
export default defineConfig({ test: { globalSetup: "./test/global.ts", testTimeout: 20_000 } });
