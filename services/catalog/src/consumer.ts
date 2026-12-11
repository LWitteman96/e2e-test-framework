import type { Kafka } from "kafkajs";
import { parseStockChanged, type StockChanged } from "./stock-changed";
import type { Stock } from "./stock";

const TOPIC = "stock.changed";

export async function handleMessage(message: string, stock: Pick<Stock, "update">) {
  let event: StockChanged;
  try {
    event = parseStockChanged(message);
  } catch (error) {
    console.error(`Skipped invalid ${TOPIC} event: ${(error as Error).message}`);
    return;
  }
  await stock.update(event);
}

/** Resolves once the consumer has joined its group. */
export async function startConsumer(kafka: Kafka, stock: Stock) {
  const admin = kafka.admin();
  await admin.connect();
  await admin.createTopics({ topics: [{ topic: TOPIC, numPartitions: 1 }] });
  await admin.disconnect();

  const consumer = kafka.consumer({ groupId: "catalog" });
  const joined = new Promise<void>((resolve) => {
    consumer.on(consumer.events.GROUP_JOIN, () => resolve());
  });
  // KafkaJS restarts the consumer itself after most crashes. When it doesn't,
  // the process would keep running without ever handling an event again.
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    if (!payload.restart) {
      console.error("Consumer stopped:", payload.error);
      process.exit(1);
    }
  });
  await consumer.connect();
  await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
  await consumer.run({
    eachMessage: ({ message }) =>
      handleMessage(message.value?.toString() ?? "", stock),
  });
  await joined;
  return consumer;
}
