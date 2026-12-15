import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { handleOrderPlaced } from "../src/handle-order";
import type { Outcome } from "../src/stock";
import { finishedSpan, parentId, spans, traceId, traceparent } from "./tracing";

const order = { orderId: "order-1", productId: "mug", quantity: 2, placedAt: "2026-01-01T10:00:00.000Z" };
const processedAt = new Date("2026-01-01T10:00:01.000Z");

let logged: ReturnType<typeof spyOn>;
beforeEach(() => {
  spans.reset();
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

function message(value: string, headers = {}) {
  return { key: Buffer.from("order-1"), value: Buffer.from(value), headers };
}

async function handle(value: string, outcome: Outcome, headers = {}) {
  const processOrder = mock(async () => outcome);
  const published: unknown[] = [];
  const publishedFrom: (string | undefined)[] = [];
  await handleOrderPlaced(message(value, headers), { processOrder }, async (...args) => {
    published.push(args);
    publishedFrom.push(trace.getActiveSpan()?.spanContext().spanId);
  });
  return { processOrder, published, publishedFrom };
}

test("a confirmed order publishes the new stock and the outcome", async () => {
  const { processOrder, published } = await handle(JSON.stringify(order), {
    status: "confirmed",
    processedAt,
    available: 3,
  });

  expect(processOrder).toHaveBeenCalledWith(order);
  expect(published).toEqual([
    ["stock.changed", "mug", { productId: "mug", available: 3, changedAt: expect.any(String) }, "order-1"],
    [
      "order.processed",
      "order-1",
      { orderId: "order-1", status: "confirmed", processedAt: "2026-01-01T10:00:01.000Z" },
      "order-1",
    ],
  ]);
});

test("no stock update for a product that is gone", async () => {
  const { published } = await handle(JSON.stringify(order), { status: "confirmed", processedAt, available: 0 });

  expect(published).toEqual([["order.processed", "order-1", expect.anything(), "order-1"]]);
});

test("a rejected order only publishes the outcome", async () => {
  const { published } = await handle(JSON.stringify(order), { status: "rejected", processedAt, available: 1 });

  expect(published).toEqual([
    [
      "order.processed",
      "order-1",
      { orderId: "order-1", status: "rejected", processedAt: "2026-01-01T10:00:01.000Z" },
      "order-1",
    ],
  ]);
});

test("handling continues the trace from the traceparent header and publishes inside it", async () => {
  const { publishedFrom } = await handle(
    JSON.stringify(order),
    { status: "confirmed", processedAt, available: 3 },
    { traceparent: Buffer.from(traceparent) },
  );

  const span = finishedSpan("process order.placed");
  expect(span.kind).toBe(SpanKind.CONSUMER);
  expect(span.spanContext().traceId).toBe(traceId);
  expect(span.parentSpanContext?.spanId).toBe(parentId);
  expect(span.attributes).toEqual({
    "messaging.system": "kafka",
    "messaging.destination.name": "order.placed",
    "messaging.kafka.message.key": "order-1",
    "order.id": "order-1",
    "order.status": "confirmed",
    "stock.available": 3,
  });
  expect(publishedFrom).toEqual([span.spanContext().spanId, span.spanContext().spanId]);
});

test("an event without traceparent starts a new trace", async () => {
  await handle(JSON.stringify(order), { status: "rejected", processedAt, available: 1 });

  const span = finishedSpan("process order.placed");
  expect(span.parentSpanContext).toBeUndefined();
  expect(span.spanContext().traceId).not.toBe(traceId);
});

test.each([
  ["empty message", "", "JSON"],
  ["broken JSON", "{oops", "JSON"],
  ["null", "null", "not a JSON object"],
  ["no orderId", JSON.stringify({ ...order, orderId: undefined }), "orderId"],
  ["empty productId", JSON.stringify({ ...order, productId: "" }), "productId"],
  ["NUL in productId", JSON.stringify({ ...order, productId: "a\0b" }), "productId"],
  ["quantity 0", JSON.stringify({ ...order, quantity: 0 }), "quantity"],
  ["quantity 101", JSON.stringify({ ...order, quantity: 101 }), "quantity"],
  ["quantity 1.5", JSON.stringify({ ...order, quantity: 1.5 }), "quantity"],
  ["quantity as text", JSON.stringify({ ...order, quantity: "2" }), "quantity"],
  ["placedAt isn't a date", JSON.stringify({ ...order, placedAt: "yesterday" }), "placedAt"],
])("an invalid event is logged and skipped, and fails its span: %s", async (_name, value, reason) => {
  const { processOrder, published } = await handle(value, { status: "confirmed", processedAt, available: 3 });

  expect(logged).toHaveBeenCalledWith(expect.stringContaining(reason));
  expect(processOrder).not.toHaveBeenCalled();
  expect(published).toEqual([]);
  const { status } = finishedSpan("process order.placed");
  expect(status.code).toBe(SpanStatusCode.ERROR);
  expect(logged).toHaveBeenCalledWith(`Skipped an invalid order.placed event: ${status.message}`);
});

test("a failed publish is passed on, so the event is delivered again", async () => {
  const processOrder = async (): Promise<Outcome> => ({ status: "rejected", processedAt, available: 1 });
  const publish = () => Promise.reject(new Error("broker is down"));

  await expect(handleOrderPlaced(message(JSON.stringify(order)), { processOrder }, publish)).rejects.toThrow(
    "broker is down",
  );
  expect(finishedSpan("process order.placed").status).toEqual({ code: SpanStatusCode.ERROR, message: "broker is down" });
});
