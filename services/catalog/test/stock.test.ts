import { beforeEach, expect, test } from "bun:test";
import { createStock, type Fetch, InventoryUnavailable } from "../src/stock";

let cache: Map<string, string>;
let requests: string[];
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

const stock = createStock(redis, "http://inventory", (url) => {
  requests.push(url);
  return inventory(url);
});

beforeEach(() => {
  cache = new Map();
  requests = [];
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
