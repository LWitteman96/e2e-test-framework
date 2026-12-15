import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ProducerRecord } from "kafkajs";
import { createApp } from "../src/app";
import { handleOrderProcessed, publishOrderPlaced } from "../src/events";
import type { OrderStore } from "../src/orders";
import { startTracing } from "../src/tracing";

const spans = new InMemorySpanExporter();
startTracing(new SimpleSpanProcessor({ exporter: spans }), "test");

const traceId = "0af7651916cd43dd8448eb211c80319c";
const parentId = "b7ad6b7169203331";
const traceparent = `00-${traceId}-${parentId}-01`;

let sent: ProducerRecord[];
let sendFails: boolean;
const producer = {
  send: async (record: ProducerRecord) => {
    if (sendFails) throw new Error("broker is down");
    sent.push(record);
    return [];
  },
};
const orders: OrderStore = { add: async () => {}, remove: async () => {}, find: async () => undefined, settle: async () => {} };
const app = createApp({
  version: "test",
  orders,
  isReady: () => true,
  publishOrderPlaced: (event) => publishOrderPlaced(producer, event),
});

const span = (name: string) => spans.getFinishedSpans().find((span) => span.name === name)!;

beforeEach(() => {
  spans.reset();
  sent = [];
  sendFails = false;
  spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  mock.restore();
});

test("POST /orders continues the incoming trace and passes it on in order.placed", async () => {
  const response = await app.request("/orders", {
    method: "POST",
    headers: { traceparent },
    body: JSON.stringify({ productId: "mug", quantity: 1 }),
  });
  const { id } = (await response.json()) as { id: string };

  const server = span("POST /orders");
  expect(server.kind).toBe(SpanKind.SERVER);
  expect(server.spanContext().traceId).toBe(traceId);
  expect(server.parentSpanContext?.spanId).toBe(parentId);
  expect(server.attributes).toEqual({
    "http.request.method": "POST",
    "http.route": "/orders",
    "http.response.status_code": 201,
    "order.id": id,
  });

  const publish = span("publish orders.order-placed");
  expect(publish.kind).toBe(SpanKind.PRODUCER);
  expect(publish.parentSpanContext?.spanId).toBe(server.spanContext().spanId);
  expect(publish.attributes).toEqual({
    "messaging.system": "kafka",
    "messaging.destination.name": "orders.order-placed",
    "messaging.kafka.message.key": id,
    "order.id": id,
  });
  expect(sent[0]?.messages[0]?.headers).toEqual({
    traceparent: `00-${traceId}-${publish.spanContext().spanId}-01`,
  });
});

test("a request without traceparent starts a new trace", async () => {
  await app.request(`/orders/${crypto.randomUUID()}`);
  const server = span("GET /orders/:id");
  expect(server.parentSpanContext).toBeUndefined();
  expect(server.attributes["http.response.status_code"]).toBe(404);
  expect(server.status.code).not.toBe(SpanStatusCode.ERROR);
});

test("a failed publish marks both spans as failed", async () => {
  sendFails = true;
  await app.request("/orders", { method: "POST", body: JSON.stringify({ productId: "mug", quantity: 1 }) });
  expect(span("publish orders.order-placed").status).toEqual({ code: SpanStatusCode.ERROR, message: "broker is down" });
  expect(span("POST /orders").status.code).toBe(SpanStatusCode.ERROR);
  expect(span("POST /orders").attributes["http.response.status_code"]).toBe(503);
});

test("a request no route matches gets a span named only by its method", async () => {
  await app.request("/nothing-here");
  const [server] = spans.getFinishedSpans();
  expect(server?.name).toBe("GET");
  expect(server?.attributes).toEqual({ "http.request.method": "GET", "http.response.status_code": 404 });
});

test("/health and /ready make no spans", async () => {
  await app.request("/health");
  await app.request("/ready");
  expect(spans.getFinishedSpans()).toEqual([]);
});

const orderId = crypto.randomUUID();
const event = JSON.stringify({ orderId, status: "confirmed", processedAt: "2026-01-01T12:00:00.000Z" });

test("handling order.processed continues the trace in its traceparent header", async () => {
  const headers = { traceparent: Buffer.from(traceparent) };
  await handleOrderProcessed({ key: Buffer.from(orderId), value: Buffer.from(event), headers }, orders);
  const process = span("process order.processed");
  expect(process.kind).toBe(SpanKind.CONSUMER);
  expect(process.spanContext().traceId).toBe(traceId);
  expect(process.parentSpanContext?.spanId).toBe(parentId);
  expect(process.attributes).toEqual({
    "messaging.system": "kafka",
    "messaging.destination.name": "order.processed",
    "messaging.kafka.message.key": orderId,
    "order.id": orderId,
  });
});

test("an event without traceparent starts a new trace", async () => {
  await handleOrderProcessed({ key: null, value: Buffer.from(event), headers: {} }, orders);
  expect(span("process order.processed").parentSpanContext).toBeUndefined();
});

test("an invalid event fails its span with the reason", async () => {
  await handleOrderProcessed({ key: null, value: Buffer.from("{}"), headers: {} }, orders);
  expect(span("process order.processed").status).toEqual({ code: SpanStatusCode.ERROR, message: "orderId is not a UUID" });
});
