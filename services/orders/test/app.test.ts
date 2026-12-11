import { beforeEach, expect, test } from "bun:test";
import { createApp } from "../src/app";
import type { OrderPlaced } from "../src/events";
import type { Order } from "../src/orders";

let stored: Map<string, Order>;
let published: OrderPlaced[];
let ready: boolean;
let publish: (event: OrderPlaced) => Promise<void>;

const app = createApp({
  version: "pr-12",
  isReady: () => ready,
  publishOrderPlaced: (event) => publish(event),
  orders: {
    add: async (order) => void stored.set(order.id, order),
    remove: async (id) => void stored.delete(id),
    find: async (id) => stored.get(id),
    settle: async () => {},
  },
});

const post = (body: unknown) =>
  app.request("/orders", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  stored = new Map();
  published = [];
  ready = true;
  publish = async (event) => void published.push(event);
});

test("POST /orders stores a pending order and publishes order.placed", async () => {
  const response = await post({ productId: "mug", quantity: 2 });
  expect(response.status).toBe(201);

  const order = (await response.json()) as Order;
  expect(order).toEqual({
    id: expect.any(String),
    productId: "mug",
    quantity: 2,
    status: "pending",
    createdAt: expect.any(String),
  });
  expect(published).toEqual([{ orderId: order.id, productId: "mug", quantity: 2, placedAt: String(order.createdAt) }]);

  const found = await app.request(`/orders/${order.id}`);
  expect(found.status).toBe(200);
  expect(await found.json()).toEqual(order);
});

test("the order is stored before order.placed is published", async () => {
  let storedWhenPublished = false;
  publish = async (event) => void (storedWhenPublished = stored.has(event.orderId));
  await post({ productId: "mug", quantity: 1 });
  expect(storedWhenPublished).toBe(true);
});

test("POST /orders answers 503 and keeps no order when publishing fails", async () => {
  publish = async () => {
    throw new Error("broker is down");
  };
  const response = await post({ productId: "mug", quantity: 1 });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: expect.any(String) });
  expect(stored.size).toBe(0);
});

test.each([
  ["no productId", { quantity: 1 }],
  ["an empty productId", { productId: "", quantity: 1 }],
  ["a productId that isn't text", { productId: 5, quantity: 1 }],
  ["no quantity", { productId: "mug" }],
  ["quantity 0", { productId: "mug", quantity: 0 }],
  ["quantity 101", { productId: "mug", quantity: 101 }],
  ["quantity 1.5", { productId: "mug", quantity: 1.5 }],
  ["quantity as text", { productId: "mug", quantity: "1" }],
  ["null", null],
  ["invalid JSON", "{"],
])("POST /orders answers 400 for %s", async (_, body) => {
  const response = await post(body);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: expect.any(String) });
  expect(stored.size).toBe(0);
  expect(published).toEqual([]);
});

test("quantities 1 and 100 are allowed", async () => {
  expect((await post({ productId: "mug", quantity: 1 })).status).toBe(201);
  expect((await post({ productId: "mug", quantity: 100 })).status).toBe(201);
});

test.each([crypto.randomUUID(), "not-a-uuid"])("GET /orders/%s answers 404", async (id) => {
  const response = await app.request(`/orders/${id}`);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test("GET /health shows the version, also when not ready", async () => {
  ready = false;
  const response = await app.request("/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ service: "orders", version: "pr-12" });
});

test("GET /ready follows readiness", async () => {
  ready = false;
  const before = await app.request("/ready");
  expect(before.status).toBe(503);
  expect(await before.json()).toEqual({ ready: false });

  ready = true;
  const after = await app.request("/ready");
  expect(after.status).toBe(200);
  expect(await after.json()).toEqual({ ready: true });
});
