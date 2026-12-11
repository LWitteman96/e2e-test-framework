import { SpanKind } from "@opentelemetry/api";
import type { Kafka, KafkaMessage } from "kafkajs";
import { parseStockChanged, type StockChanged } from "./stock-changed";
import type { Stock } from "./stock";
import { contextFrom, fail, inSpan } from "./tracing";

const TOPIC = "stock.changed";

type Message = Pick<KafkaMessage, "key" | "value" | "headers">;

export function handleMessage(message: Message, stock: Pick<Stock, "update">) {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (value !== undefined) headers[name] = value.toString();
  }
  const attributes = {
    "messaging.system": "kafka",
    "messaging.destination.name": TOPIC,
    "messaging.kafka.message.key": message.key?.toString() ?? "",
  };
  const options = { kind: SpanKind.CONSUMER, attributes };

  return inSpan(`process ${TOPIC}`, options, async (span) => {
    let event: StockChanged;
    try {
      event = parseStockChanged(message.value?.toString() ?? "");
    } catch (error) {
      console.error(`Skipped invalid ${TOPIC} event: ${(error as Error).message}`);
      fail(span, error);
      return;
    }
    await stock.update(event);
  }, contextFrom(headers));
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
    eachMessage: ({ message }) => handleMessage(message, stock),
  });
  await joined;
  return consumer;
}
