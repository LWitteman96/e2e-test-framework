import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { handleMessage } from "../src/consumer";
import { span, spans, traceId, parentId, traceparent } from "./tracing";

const message = (value: string, headers = {}) => ({
  key: Buffer.from("mug"),
  value: Buffer.from(value),
  headers,
});

const valid = {
  productId: "mug",
  available: 3,
  changedAt: "2026-01-02T03:04:05.678Z",
};

const errorLog = spyOn(console, "error");
beforeEach(() => {
  errorLog.mockReset();
  spans.reset();
});
afterEach(() => void errorLog.mockReset());

test("a valid event updates the stock", async () => {
  const update = mock(async () => {});
  await handleMessage(message(JSON.stringify(valid)), { update });
  expect(update).toHaveBeenCalledWith(valid);
});

test.each([
  ["JSON", "{"],
  ["an object", "null"],
  ["productId", JSON.stringify({ ...valid, productId: "" })],
  ["available", JSON.stringify({ ...valid, available: -1 })],
  ["available", JSON.stringify({ ...valid, available: "3" })],
  ["changedAt", JSON.stringify({ ...valid, changedAt: "yesterday" })],
])("an event with an invalid part (%s) is logged and skipped", async (reason, value) => {
  const update = mock(async () => {});
  await handleMessage(message(value), { update });
  expect(update).not.toHaveBeenCalled();
  expect(errorLog.mock.calls[0]?.[0]).toContain(reason);
});

test("a failed update is passed on, so Kafka delivers the event again", async () => {
  const update = async () => { throw new Error("Redis is down"); };
  await expect(handleMessage(message(JSON.stringify(valid)), { update })).rejects.toThrow("Redis is down");
});

test("handling an event continues the trace in its traceparent header", async () => {
  const headers = { traceparent: Buffer.from(traceparent) };
  await handleMessage(message(JSON.stringify(valid), headers), { update: async () => {} });
  const processed = span("process stock.changed");
  expect(processed.kind).toBe(SpanKind.CONSUMER);
  expect(processed.spanContext().traceId).toBe(traceId);
  expect(processed.parentSpanContext?.spanId).toBe(parentId);
  expect(processed.attributes).toEqual({
    "messaging.system": "kafka",
    "messaging.destination.name": "stock.changed",
    "messaging.kafka.message.key": "mug",
  });
  expect(processed.status.code).not.toBe(SpanStatusCode.ERROR);
});

test("an event without traceparent starts a new trace", async () => {
  await handleMessage(message(JSON.stringify(valid)), { update: async () => {} });
  expect(span("process stock.changed").parentSpanContext).toBeUndefined();
});

test("the span of an invalid event fails with the reason", async () => {
  await handleMessage(message("null"), { update: async () => {} });
  expect(span("process stock.changed").status).toEqual({
    code: SpanStatusCode.ERROR,
    message: "not an object",
  });
});
