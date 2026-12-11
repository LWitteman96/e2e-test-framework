import { expect, spyOn, test } from "bun:test";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { createApp } from "../src/app";
import { span, spans, traceId, parentId, traceparent } from "./tracing";
import { InventoryUnavailable } from "../src/stock";

const mug = { id: "mug", name: "Mug", description: "Holds coffee", priceCents: 1250 };
const pen = { id: "pen", name: "Pen", description: "Writes", priceCents: 300 };

const dependencies = {
  version: "pr-12",
  isReady: () => true,
  products: {
    list: async () => [mug, pen],
    find: async (id: string) => [mug, pen].find((product) => product.id === id),
  },
  stock: { available: async (id: string) => (id === "mug" ? 4 : 0) },
};

async function get(
  path: string,
  overrides: Partial<typeof dependencies> = {},
  headers: Record<string, string> = {},
) {
  spans.reset();
  const app = createApp({ ...dependencies, ...overrides });
  const response = await app.request(path, { headers });
  return { status: response.status, body: await response.json() };
}

test("GET /health shows the version", async () => {
  expect(await get("/health")).toEqual({
    status: 200,
    body: { service: "catalog", version: "pr-12" },
  });
});

test("GET /ready", async () => {
  expect(await get("/ready")).toEqual({ status: 200, body: { ready: true } });
  expect(await get("/ready", { isReady: () => false })).toEqual({
    status: 503,
    body: { ready: false },
  });
});

test("GET /products lists the products with their stock", async () => {
  expect(await get("/products")).toEqual({
    status: 200,
    body: { products: [{ ...mug, available: 4 }, { ...pen, available: 0 }] },
  });
});

test("GET /products/:id", async () => {
  expect(await get("/products/mug")).toEqual({ status: 200, body: { ...mug, available: 4 } });
  expect(await get("/products/nope")).toEqual({
    status: 404,
    body: { error: "Product not found" },
  });
});

test.each(["/products", "/products/mug"])("GET %s is a 503 without inventory", async (path) => {
  const errorLog = spyOn(console, "error").mockImplementation(() => {});
  const stock = {
    available: async () => { throw new InventoryUnavailable("Inventory can't be reached"); },
  };
  expect(await get(path, { stock })).toEqual({
    status: 503,
    body: { error: "Inventory can't be reached" },
  });
  errorLog.mockRestore();
});

test("a request continues the trace in its traceparent header", async () => {
  await get("/products/mug", {}, { traceparent });
  const request = span("GET /products/:id");
  expect(request.kind).toBe(SpanKind.SERVER);
  expect(request.spanContext().traceId).toBe(traceId);
  expect(request.parentSpanContext?.spanId).toBe(parentId);
  expect(request.attributes).toEqual({
    "http.request.method": "GET",
    "http.route": "/products/:id",
    "http.response.status_code": 200,
  });
});

test("a request without traceparent starts a new trace", async () => {
  await get("/products");
  expect(span("GET /products").parentSpanContext).toBeUndefined();
});

test("health checks and unknown paths", async () => {
  await get("/health");
  await get("/ready");
  expect(spans.getFinishedSpans()).toEqual([]);
  await get("/nowhere");
  expect(span("GET").attributes).toEqual({
    "http.request.method": "GET",
    "http.response.status_code": 404,
  });
});

test("a 5xx answer fails the request's span", async () => {
  const errorLog = spyOn(console, "error").mockImplementation(() => {});
  const stock = {
    available: async () => { throw new InventoryUnavailable("Inventory can't be reached"); },
  };
  await get("/products/mug", { stock });
  const request = span("GET /products/:id");
  expect(request.status).toEqual({
    code: SpanStatusCode.ERROR,
    message: "Inventory can't be reached",
  });
  expect(request.events.map((event) => event.name)).toEqual(["exception"]);
  errorLog.mockRestore();
});
