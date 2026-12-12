import { propagation, ROOT_CONTEXT, SpanKind } from "@opentelemetry/api";
import type { KafkaMessage } from "kafkajs";
import { type OrderPlaced, parseOrderPlaced } from "./events";
import type { Publish } from "./publish";
import type { Stock } from "./stock";
import { fail, tracer } from "./tracing";

type Message = Pick<KafkaMessage, "key" | "value" | "headers">;

export function handleOrderPlaced(message: Message, stock: Pick<Stock, "processOrder">, publish: Publish) {
  const key = message.key?.toString() ?? "";
  const parent = propagation.extract(ROOT_CONTEXT, message.headers ?? {}, {
    keys: (headers) => Object.keys(headers),
    get: (headers, name) => headers[name]?.toString(),
  });
  const attributes = {
    "messaging.system": "kafka",
    "messaging.destination.name": "order.placed",
    "messaging.kafka.message.key": key,
  };

  return tracer.startActiveSpan("process order.placed", { kind: SpanKind.CONSUMER, attributes }, parent, async (span) => {
    try {
      let order: OrderPlaced;
      try {
        order = parseOrderPlaced(message.value?.toString() ?? "");
      } catch (error) {
        console.error(`Skipped an invalid order.placed event: ${(error as Error).message}`);
        fail(span, error);
        return;
      }
      const { orderId, productId } = order;
      span.setAttribute("order.id", orderId);
      const { status, processedAt, available } = await stock.processOrder(order);
      span.setAttribute("order.status", status);
      if (available !== null) span.setAttribute("stock.available", available);

      // Events use uppercase enum values, like the rest of our enums.
      const eventStatus = status === "confirmed" ? "CONFIRMED" : "REJECTED";

      // A repeated event is published again too: the service may have died after the
      // commit but before publishing. It carries the current stock, because the stock
      // from back then would overwrite newer values in the catalog.
      if (status === "confirmed" && available !== null) {
        await publish("stock.changed", productId, { productId, available, changedAt: new Date().toISOString() }, orderId);
      }
      await publish("order.processed", orderId, { orderId, status: eventStatus, processedAt: processedAt.toISOString() }, orderId);
    } catch (error) {
      fail(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}
