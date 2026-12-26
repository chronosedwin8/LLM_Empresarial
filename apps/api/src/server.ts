import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";

const config = loadConfig();
const app = await buildApp(config);
await app.listen({ port: config.PORT, host: config.HOST });
app.log.info(config.INFERENCE_MODE === "live" ? "Inferencia REAL: las respuestas generan costo en AWS" : "Inferencia simulada: sin llamadas a AWS");
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void app.close().then(() => process.exit(0)));
