import { SQL } from "bun";
import { Kafka } from "kafkajs";
import { createApp } from "./app";
import { handleOrderProcessed, publishOrderPlaced } from "./events";
import { migrate } from "./migrate";
import { postgresOrders } from "./orders";
import { exportTo, startTracing } from "./tracing";

function required(name: string) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

const version = process.env.VERSION || "dev";
const tracing = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  ? startTracing(exportTo(process.env.OTEL_EXPORTER_OTLP_ENDPOINT), version)
  : undefined;

const sql = new SQL(required("DATABASE_URL"));
const kafkaConfig = { clientId: "orders", brokers: required("KAFKA_BROKERS").split(",") };
const kafka = new Kafka(kafkaConfig);
// Its own client with few retries, so that POST /orders answers 503 within seconds
// when the broker is down. Setting them on the producer doesn't limit reconnecting.
const producer = new Kafka({ ...kafkaConfig, requestTimeout: 3000, retry: { retries: 1 } }).producer();
const consumer = kafka.consumer({ groupId: "orders" });
const orders = postgresOrders(sql);
let ready = false;

const app = createApp({
  version,
  orders,
  isReady: () => ready,
  publishOrderPlaced: (event) => publishOrderPlaced(producer, event),
});

const server = Bun.serve({ port: process.env.PORT || 3002, fetch: app.fetch });
console.log(`orders listens on port ${server.port}`);

process.on("SIGTERM", async () => {
  await server.stop();
  await consumer.disconnect();
  await producer.disconnect();
  await sql.close();
  // Shutting down hangs instead of failing when the collector is gone.
  await Promise.race([
    tracing?.shutdown().catch((error) => console.error("Could not send the last spans:", error)),
    Bun.sleep(2000),
  ]);
  process.exit(0);
});

async function start() {
  await migrate(sql);

  const admin = kafka.admin();
  await admin.connect();
  await admin.createTopics({ topics: [{ topic: "orders.order-placed" }, { topic: "order.processed" }] });
  await admin.disconnect();

  await producer.connect();
  await consumer.connect();
  consumer.on(consumer.events.GROUP_JOIN, () => {
    ready = true;
  });
  await consumer.subscribe({ topic: "order.processed", fromBeginning: true });
  await consumer.run({
    eachMessage: ({ message }) => handleOrderProcessed(message, orders),
  });
}

start().catch((error) => {
  console.error("orders could not start:", error);
  process.exit(1);
});
