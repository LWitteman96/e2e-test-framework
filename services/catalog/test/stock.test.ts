import { beforeEach, expect, test } from "bun:test";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { span, spans } from "./tracing";
import { createStock, type Fetch, InventoryUnavailable } from "../src/stock";

let cache: Map<string, string>;
let requests: string[];
let sentHeaders: Record<string, string>;
let inventory: Fetch;

// Just enough Redis for the commands the service sends.
const redis = {
  async send(command: string, [key, value, ...options]: string[]) {
    if (command === "GET") return cache.get(key!) ?? null;
    if (options.includes("NX") && cache.has(key!)) return null;
    cache.set(key!, value!);
    return "OK";
  },
};

const stock = createStock(redis, "http://inventory", (url, init) => {
  requests.push(url);
  sentHeaders = init?.headers as Record<string, string>;
  return inventory(url);
});

beforeEach(() => {
  cache = new Map();
  requests = [];
  spans.reset();
  inventory = async () => Response.json({ productId: "mug", available: 7 });
});

test("asks inventory once, then uses the cache", async () => {
  expect(await stock.available("mug")).toBe(7);
  expect(await stock.available("mug")).toBe(7);
  expect(requests).toEqual(["http://inventory/stock/mug"]);
});

test("escapes the product id in the inventory URL", async () => {
  await stock.available("a/b");
  expect(requests).toEqual(["http://inventory/stock/a%2Fb"]);
});

test("a cached 0 is used", async () => {
  await stock.update({ productId: "mug", available: 0, changedAt: "" });
  expect(await stock.available("mug")).toBe(0);
  expect(requests).toEqual([]);
});

test("an event replaces the cached stock, also when it comes twice", async () => {
  await stock.available("mug");
  const event = { productId: "mug", available: 3, changedAt: "" };
  await stock.update(event);
  await stock.update(event);
  expect(await stock.available("mug")).toBe(3);
});

test("a slow inventory answer doesn't overwrite a newer event", async () => {
  inventory = async () => {
    await stock.update({ productId: "mug", available: 6, changedAt: "" });
    return Response.json({ productId: "mug", available: 7 });
  };
  await stock.available("mug");
  expect(await stock.available("mug")).toBe(6);
});

test("a product inventory doesn't know has 0, which isn't cached", async () => {
  inventory = async () => Response.json({ error: "Not found" }, { status: 404 });
  expect(await stock.available("mug")).toBe(0);
  expect(cache.size).toBe(0);
});

test.each<[string, Fetch]>([
  ["no connection", async () => { throw new Error("ECONNREFUSED"); }],
  ["an error status", async () => new Response("", { status: 500 })],
  ["an invalid body", async () => Response.json({})],
])("inventory is unavailable on %s", async (_, answer) => {
  inventory = answer;
  await expect(stock.available("mug")).rejects.toBeInstanceOf(InventoryUnavailable);
});

test("a miss looks up the stock in inventory, sending the trace along", async () => {
  await stock.available("mug");
  const lookup = span("stock lookup");
  const call = span("GET /stock/:productId");
  expect(lookup.attributes).toEqual({ "product.id": "mug", "cache.hit": false });
  expect(call.kind).toBe(SpanKind.CLIENT);
  expect(call.parentSpanContext?.spanId).toBe(lookup.spanContext().spanId);
  expect(call.attributes).toEqual({
    "server.address": "inventory",
    "http.request.method": "GET",
    "http.response.status_code": 200,
  });
  const { traceId, spanId } = call.spanContext();
  expect(sentHeaders.traceparent).toBe(`00-${traceId}-${spanId}-01`);
});

test("a hit doesn't call inventory", async () => {
  await stock.available("mug");
  spans.reset();
  await stock.available("mug");
  expect(span("stock lookup").attributes["cache.hit"]).toBe(true);
  expect(spans.getFinishedSpans()).toHaveLength(1);
});

test("a failed inventory call fails its span", async () => {
  inventory = async () => new Response("", { status: 502 });
  await expect(stock.available("mug")).rejects.toThrow();
  const call = span("GET /stock/:productId");
  expect(call.status).toEqual({ code: SpanStatusCode.ERROR, message: "Inventory answered 502" });
  expect(call.attributes["http.response.status_code"]).toBe(502);
  expect(call.events.map((event) => event.name)).toEqual(["exception"]);
});
