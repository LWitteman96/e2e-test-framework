import { createApp } from "./app";
import { readConfig, type Config } from "./config";
import { startTracing } from "./tracing";

let config: Config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const tracing = startTracing(config.otlpEndpoint, config.version);
const server = Bun.serve({ port: config.port, fetch: createApp(config).fetch });
console.log(`storefront ${config.version} listens on port ${server.port}`);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    await server.stop();
    // Sends the last spans. When the collector is gone this rejects only after the exporter's 10 s timeout,
    // which is all of Docker's grace period, so don't wait for it that long.
    const shutdown = tracing?.shutdown().catch((error) => console.error("Tracing didn't shut down cleanly:", error));
    await Promise.race([shutdown, Bun.sleep(2000)]);
    process.exit(0);
  });
}
