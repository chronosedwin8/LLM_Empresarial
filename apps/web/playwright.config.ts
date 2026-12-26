import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.loadEnvFile("../../.env");
// Base de pruebas y modo simulado siempre, sin importar lo que diga .env.
export default defineConfig({
  testDir: "e2e", fullyParallel: true, workers: 5, timeout: 40_000, reporter: "list",
  use: { baseURL: "http://localhost:3100", channel: "msedge", actionTimeout: 8000, trace: "retain-on-failure" },
  webServer: {
    command: "node src/server.ts", cwd: "../api", url: "http://localhost:3100/api/health", reuseExistingServer: false,
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL!, PORT: "3100", HOST: "localhost", APP_ORIGIN: "http://localhost:3100", INFERENCE_MODE: "simulated", S3_BUCKET: "", BRAND_DIR: process.env.E2E_BRAND_DIR ?? "", FILES_DIR: join(tmpdir(), "aiw-test-files"), WEB_DIST: `${import.meta.dirname}/dist` },
  },
});
