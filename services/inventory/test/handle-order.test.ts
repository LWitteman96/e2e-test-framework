import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { handleOrderPlaced } from "../src/handle-order";
import type { Outcome } from "../src/stock";

const order = { orderId: "order-1", productId: "mug", quantity: 2, placedAt: "2026-01-01T10:00:00.000Z" };
const processedAt = new Date("2026-01-01T10:00:01.000Z");

let logged: ReturnType<typeof spyOn>;
beforeEach(() => {
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

async function handle(message: string, outcome: Outcome) {
  const processOrder = mock(async () => outcome);
  const published: unknown[] = [];
  await handleOrderPlaced(message, { processOrder }, async (...args) => {
    published.push(args);
  });
  return { processOrder, published };
}

test("a confirmed order publishes the new stock and the outcome", async () => {
  const { processOrder, published } = await handle(JSON.stringify(order), {
    status: "confirmed",
    processedAt,
    available: 3,
  });

  expect(processOrder).toHaveBeenCalledWith(order);
  expect(published).toEqual([
    ["stock.changed", "mug", { productId: "mug", available: 3, changedAt: expect.any(String) }],
    [
      "order.processed",
      "order-1",
      { orderId: "order-1", status: "confirmed", processedAt: "2026-01-01T10:00:01.000Z" },
    ],
  ]);
});

test("no stock update for a product that is gone", async () => {
  const { published } = await handle(JSON.stringify(order), { status: "confirmed", processedAt, available: 0 });

  expect(published).toEqual([["order.processed", "order-1", expect.anything()]]);
});

test("a rejected order only publishes the outcome", async () => {
  const { published } = await handle(JSON.stringify(order), { status: "rejected", processedAt, available: 1 });

  expect(published).toEqual([
    [
      "order.processed",
      "order-1",
      { orderId: "order-1", status: "rejected", processedAt: "2026-01-01T10:00:01.000Z" },
    ],
  ]);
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
])("an invalid event is logged and skipped: %s", async (_name, message, reason) => {
  const { processOrder, published } = await handle(message, { status: "confirmed", processedAt, available: 3 });

  expect(logged).toHaveBeenCalledWith(expect.stringContaining(reason));
  expect(processOrder).not.toHaveBeenCalled();
  expect(published).toEqual([]);
});

test("a failed publish is passed on, so the event is delivered again", async () => {
  const processOrder = async (): Promise<Outcome> => ({ status: "rejected", processedAt, available: 1 });
  const publish = () => Promise.reject(new Error("broker is down"));

  await expect(handleOrderPlaced(JSON.stringify(order), { processOrder }, publish)).rejects.toThrow("broker is down");
});
