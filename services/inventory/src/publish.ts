import { context, propagation, SpanKind } from "@opentelemetry/api";
import type { Producer } from "kafkajs";
import type { OrderProcessed, StockChanged } from "./events";
import { fail, tracer } from "./tracing";

export type Publish = (
  topic: "order.processed" | "stock.changed",
  key: string,
  event: OrderProcessed | StockChanged,
  orderId: string,
) => Promise<void>;

export function createPublish(producer: Pick<Producer, "send">): Publish {
  return (topic, key, event, orderId) => {
    const attributes = {
      "messaging.system": "kafka",
      "messaging.destination.name": topic,
      "messaging.kafka.message.key": key,
      "order.id": orderId,
    };
    return tracer.startActiveSpan(`publish ${topic}`, { kind: SpanKind.PRODUCER, attributes }, async (span) => {
      try {
        const headers: Record<string, string> = {};
        propagation.inject(context.active(), headers);
        await producer.send({ topic, messages: [{ key, value: JSON.stringify(event), headers }] });
      } catch (error) {
        fail(span, error);
        throw error;
      } finally {
        span.end();
      }
    });
  };
}
