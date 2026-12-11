import { SQL } from "bun";
import { Kafka } from "kafkajs";
import { createApp } from "./app";
import { handleOrderPlaced } from "./handle-order";
import { migrate } from "./migrate";
import { createPublish } from "./publish";
import { createStock } from "./stock";
import { exportTo, startTracing } from "./tracing";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

const databaseUrl = required("DATABASE_URL");
const brokers = required("KAFKA_BROKERS").split(",");
const version = process.env.VERSION || "dev";
const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const tracing = otlpEndpoint ? startTracing(exportTo(otlpEndpoint), version) : undefined;

// Bun drops a request after 10 seconds, so a lost database has to fail sooner to
// still give an error response. The default is 30 seconds.
const sql = new SQL(databaseUrl, { connectionTimeout: 5 });
const stock = createStock(sql);
const kafka = new Kafka({ clientId: "inventory", brokers });
const producer = kafka.producer();
const consumer = kafka.consumer({ groupId: "inventory" });

let ready = false;
const app = createApp({ version, isReady: () => ready, stock });
const server = Bun.serve({ port: process.env.PORT || 3003, fetch: app.fetch });
console.log(`inventory listens on port ${server.port}`);

process.on("SIGTERM", async () => {
  await server.stop();
  await consumer.disconnect();
  await producer.disconnect();
  await sql.close();
  // Sending the last spans rejects or hangs when the collector is gone, so it gets 2 seconds.
  await Promise.race([tracing?.shutdown().catch(() => {}), Bun.sleep(2000)]);
  process.exit(0);
});

const publish = createPublish(producer);

await migrate(sql);

const admin = kafka.admin();
await admin.connect();
await admin.createTopics({
  topics: ["order.placed", "order.processed", "stock.changed"].map((topic) => ({ topic, numPartitions: 1 })),
});
await admin.disconnect();

await producer.connect();
await consumer.connect();
consumer.on(consumer.events.GROUP_JOIN, () => {
  ready = true;
});
await consumer.subscribe({ topic: "order.placed", fromBeginning: true });
await consumer.run({
  eachMessage: ({ message }) => handleOrderPlaced(message, stock, publish),
});
