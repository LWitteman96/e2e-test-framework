import { beforeEach, expect, spyOn, test } from "bun:test";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { createApp } from "../src/app";
import { finishedSpan, parentId, spans, traceId, traceparent } from "./tracing";

beforeEach(() => spans.reset());

let ready = true;
const app = createApp({
  version: "pr-12",
  isReady: () => ready,
  stock: {
    getAvailable: async (productId) => {
      if (productId === "broken") throw new Error("database is down");
      return { mug: 5, "sold-out": 0 }[productId] ?? null;
    },
  },
});

async function get(path: string, headers = {}) {
  const response = await app.request(path, { headers });
  return { status: response.status, body: await response.json() };
}

test("health shows the service and version", async () => {
  expect(await get("/health")).toEqual({ status: 200, body: { service: "inventory", version: "pr-12" } });
});

test("ready follows the startup state", async () => {
  ready = false;
  expect(await get("/ready")).toEqual({ status: 503, body: { ready: false } });
  ready = true;
  expect(await get("/ready")).toEqual({ status: 200, body: { ready: true } });
});

test("stock returns what is available, also when that is 0", async () => {
  expect(await get("/stock/mug")).toEqual({ status: 200, body: { productId: "mug", available: 5 } });
  expect(await get("/stock/sold-out")).toEqual({ status: 200, body: { productId: "sold-out", available: 0 } });
});

test("errors are JSON", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  expect(await get("/stock/unknown")).toEqual({ status: 404, body: { error: "Product not found" } });
  expect(await get("/nowhere")).toEqual({ status: 404, body: { error: "Not found" } });
  expect(await get("/stock/broken")).toEqual({ status: 500, body: { error: "Internal server error" } });
  log.mockRestore();
});

test("a request continues the trace from its traceparent header", async () => {
  await get("/stock/mug", { traceparent });

  const span = finishedSpan("GET /stock/:productId");
  expect(span.kind).toBe(SpanKind.SERVER);
  expect(span.spanContext().traceId).toBe(traceId);
  expect(span.parentSpanContext?.spanId).toBe(parentId);
  expect(span.attributes).toEqual({
    "http.request.method": "GET",
    "http.route": "/stock/:productId",
    "http.response.status_code": 200,
  });
});

test("a request without traceparent starts a new trace", async () => {
  await get("/stock/mug");

  expect(finishedSpan("GET /stock/:productId").parentSpanContext).toBeUndefined();
});

test("a failing request fails its span with the error", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  await get("/stock/broken");
  log.mockRestore();

  const span = finishedSpan("GET /stock/:productId");
  expect(span.status).toEqual({ code: SpanStatusCode.ERROR, message: "database is down" });
  expect(span.events.map((event) => event.name)).toEqual(["exception"]);
});

test("health, ready and unknown paths get no route span", async () => {
  await get("/health");
  await get("/ready");
  await get("/nowhere");

  expect(spans.getFinishedSpans().map((span) => [span.name, span.attributes["http.route"]])).toEqual([["GET", undefined]]);
});
