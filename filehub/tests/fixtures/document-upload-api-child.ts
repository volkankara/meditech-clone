import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";

// A real API in its own bounded process. No production diagnostics endpoint or test client/storage memory.
const app = await buildApp(loadConfig({ ...process.env, NODE_ENV: "test", DMS_SERVER_PROCESSING_ENABLED: "false" }));
const address = await app.listen({ host: "127.0.0.1", port: 0 });
let baseline = process.memoryUsage();
let peak = { ...baseline };
const sample = () => {
  const memory = process.memoryUsage();
  for (const key of ["rss", "heapUsed", "external", "arrayBuffers"] as const) peak[key] = Math.max(peak[key], memory[key]);
};
const timer = setInterval(sample, 5);
process.on("message", (message: { id: number; command: string }) => {
  void (async () => {
    if (message.command === "measure") { baseline = process.memoryUsage(); peak = { ...baseline }; }
    if (message.command === "stop") { clearInterval(timer); await app.close(); }
    sample();
    process.send?.({ id: message.id, baseline, peak });
    if (message.command === "stop") process.disconnect();
  })().catch((error: unknown) => { process.send?.({ id: message.id, error: String(error) }); });
});
process.send?.({ address });
