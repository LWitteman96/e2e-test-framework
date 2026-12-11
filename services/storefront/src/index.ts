import { createApp } from "./app";
import { readConfig, type Config } from "./config";

let config: Config;
try {
  config = readConfig(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const server = Bun.serve({ port: config.port, fetch: createApp(config).fetch });
console.log(`storefront ${config.version} listens on port ${server.port}`);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    await server.stop();
    process.exit(0);
  });
}
