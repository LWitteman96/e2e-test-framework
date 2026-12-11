import { SQL } from "bun";
import { type Consumer, Kafka } from "kafkajs";
import { createApp } from "./app";
import { config } from "./config";
import { startConsumer } from "./consumer";
import { migrate } from "./migrate";
import { createProducts } from "./products";
import { createRedis } from "./redis";
import { createStock } from "./stock";
import { exportTo, setupTracing } from "./tracing";

const tracing = config.otlpEndpoint
  ? setupTracing(exportTo(config.otlpEndpoint), config.version)
  : undefined;

const sql = new SQL(config.databaseUrl);
const redis = createRedis(config.redisUrl);
const kafka = new Kafka({ clientId: "catalog", brokers: config.kafkaBrokers });
const stock = createStock(redis, config.inventoryUrl, fetch);

let consumer: Consumer | undefined;

const app = createApp({
  version: config.version,
  isReady: () => consumer !== undefined,
  products: createProducts(sql),
  stock,
});
const server = Bun.serve({ port: config.port, fetch: (request) => app.fetch(request) });
console.log(`catalog ${config.version} listens on port ${server.port}`);

process.on("SIGTERM", async () => {
  await server.stop();
  await consumer?.disconnect();
  redis.close();
  await sql.close();
  // Without a collector, shutdown can hang instead of failing.
  const sent = tracing?.shutdown().catch((error) => {
    console.error("Couldn't send the last spans:", error);
  });
  await Promise.race([sent, Bun.sleep(2000)]);
  process.exit(0);
});

try {
  await migrate(sql);
  await redis.connect();
  consumer = await startConsumer(kafka, stock);
  console.log("catalog is ready");
} catch (error) {
  console.error("Startup failed:", error);
  process.exit(1);
}
