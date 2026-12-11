import { beforeEach, expect, test } from "bun:test";
import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { createPublish } from "../src/publish";
import { tracer } from "../src/tracing";
import { finishedSpan, spans } from "./tracing";

beforeEach(() => spans.reset());

const event = { orderId: "order-1", status: "confirmed" as const, processedAt: "2026-01-01T10:00:01.000Z" };

test("publishing is a child span whose context goes along in the traceparent header", async () => {
  const sent: any[] = [];
  const publish = createPublish({ send: async (record) => (sent.push(record), []) });

  await tracer.startActiveSpan("process order.placed", async (parent) => {
    await publish("order.processed", "order-1", event, "order-1");
    parent.end();
  });

  const span = finishedSpan("publish order.processed");
  const parent = finishedSpan("process order.placed");
  expect(span.kind).toBe(SpanKind.PRODUCER);
  expect(span.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
  expect(span.attributes).toEqual({
    "messaging.system": "kafka",
    "messaging.destination.name": "order.processed",
    "messaging.kafka.message.key": "order-1",
    "order.id": "order-1",
  });
  const { traceId, spanId } = span.spanContext();
  expect(sent).toEqual([
    {
      topic: "order.processed",
      messages: [{ key: "order-1", value: JSON.stringify(event), headers: { traceparent: `00-${traceId}-${spanId}-01` } }],
    },
  ]);
});

test("a failed publish fails the span", async () => {
  const publish = createPublish({ send: () => Promise.reject(new Error("broker is down")) });

  await expect(publish("order.processed", "order-1", event, "order-1")).rejects.toThrow("broker is down");
  expect(finishedSpan("publish order.processed").status).toEqual({
    code: SpanStatusCode.ERROR,
    message: "broker is down",
  });
  expect(trace.getActiveSpan()).toBeUndefined();
});
