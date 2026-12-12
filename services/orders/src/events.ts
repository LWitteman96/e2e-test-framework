import { context, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, type TextMapGetter } from "@opentelemetry/api";
import type { IHeaders, KafkaMessage, Producer } from "kafkajs";
import { isUuid, type OrderStore } from "./orders";
import { failSpan, messagingAttributes, tracer } from "./tracing";

export type OrderPlaced = {
  orderId: string;
  productId: string;
  quantity: number;
  placedAt: string;
};

export type OrderProcessed = {
  orderId: string;
  status: "confirmed" | "rejected";
  processedAt: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const kafkaHeaders: TextMapGetter<IHeaders> = {
  keys: (headers) => Object.keys(headers),
  get: (headers, key) => headers[key]?.toString(),
};

export function publishOrderPlaced(producer: Pick<Producer, "send">, event: OrderPlaced) {
  const topic = "orders.order-placed";
  const attributes = { ...messagingAttributes(topic, event.orderId), "order.id": event.orderId };
  return tracer.startActiveSpan(`publish ${topic}`, { kind: SpanKind.PRODUCER, attributes }, async (span) => {
    const headers: Record<string, string> = {};
    propagation.inject(context.active(), headers);
    try {
      await producer.send({ topic, messages: [{ key: event.orderId, value: JSON.stringify(event), headers }] });
    } catch (error) {
      failSpan(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Throws an error with the reason when the message isn't a valid event. */
export function parseOrderProcessed(message: string): OrderProcessed {
  const event = JSON.parse(message);
  if (typeof event !== "object" || event === null) throw new Error("not an object");

  const { orderId, status, processedAt } = event;
  if (!isUuid(orderId)) throw new Error("orderId is not a UUID");
  if (status !== "confirmed" && status !== "rejected") throw new Error("status is not confirmed or rejected");
  if (typeof processedAt !== "string" || !ISO_DATE.test(processedAt) || Number.isNaN(Date.parse(processedAt))) {
    throw new Error("processedAt is not an ISO 8601 date");
  }
  return { orderId, status, processedAt };
}

export function handleOrderProcessed(message: Pick<KafkaMessage, "key" | "value" | "headers">, orders: OrderStore) {
  const topic = "order.processed";
  const parent = propagation.extract(ROOT_CONTEXT, message.headers ?? {}, kafkaHeaders);
  const attributes = messagingAttributes(topic, message.key?.toString());
  return tracer.startActiveSpan(`process ${topic}`, { kind: SpanKind.CONSUMER, attributes }, parent, async (span) => {
    const value = String(message.value);
    try {
      let event: OrderProcessed;
      try {
        event = parseOrderProcessed(value);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`Skipped an invalid ${topic} event: ${reason}. Event: ${value}`);
        span.setStatus({ code: SpanStatusCode.ERROR, message: reason });
        return;
      }
      span.setAttribute("order.id", event.orderId);
      // A failure here is thrown, so that the consumer tries the event again.
      await orders.settle(event.orderId, event.status);
    } catch (error) {
      failSpan(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}
