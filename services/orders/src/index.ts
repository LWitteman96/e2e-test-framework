import { SQL } from "bun";
import { Kafka } from "kafkajs";
import { createApp } from "./app";
import { handleOrderProcessed } from "./events";
import { migrate } from "./migrate";
import { postgresOrders } from "./orders";

function required(name: string) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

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
  version: process.env.VERSION || "dev",
  orders,
  isReady: () => ready,
  async publishOrderPlaced(event) {
    await producer.send({
      topic: "order.placed",
      messages: [{ key: event.orderId, value: JSON.stringify(event) }],
    });
  },
});

const server = Bun.serve({ port: process.env.PORT || 3002, fetch: app.fetch });
console.log(`orders listens on port ${server.port}`);

process.on("SIGTERM", async () => {
  await server.stop();
  await consumer.disconnect();
  await producer.disconnect();
  await sql.close();
  process.exit(0);
});

async function start() {
  await migrate(sql);

  const admin = kafka.admin();
  await admin.connect();
  await admin.createTopics({ topics: [{ topic: "order.placed" }, { topic: "order.processed" }] });
  await admin.disconnect();

  await producer.connect();
  await consumer.connect();
  consumer.on(consumer.events.GROUP_JOIN, () => {
    ready = true;
  });
  await consumer.subscribe({ topic: "order.processed", fromBeginning: true });
  await consumer.run({
    eachMessage: ({ message }) => handleOrderProcessed(String(message.value), orders),
  });
}

start().catch((error) => {
  console.error("orders could not start:", error);
  process.exit(1);
});
