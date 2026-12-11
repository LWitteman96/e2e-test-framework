import { afterEach, beforeEach, expect, mock, spyOn, test, type Mock } from "bun:test";
import { handleOrderProcessed } from "../src/events";

const orderId = crypto.randomUUID();
const message = (value: string) => ({ key: null, value: Buffer.from(value), headers: {} });
const valid = { orderId, status: "confirmed", processedAt: "2026-01-01T12:00:00.000Z" };

const settle = mock(async (_id: string, _status: string) => {});
const orders = { add: async () => {}, remove: async () => {}, find: async () => undefined, settle };
let logError: Mock<typeof console.error>;

beforeEach(() => {
  settle.mockClear();
  logError = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logError.mockRestore();
});

test.each(["confirmed", "rejected"])("%s is passed on to the order", async (status) => {
  await handleOrderProcessed(message(JSON.stringify({ ...valid, status })), orders);
  expect(settle.mock.calls).toEqual([[orderId, status]]);
});

test.each([
  ["JSON", "{"],
  ["not an object", "null"],
  ["orderId", JSON.stringify({ ...valid, orderId: "1" })],
  ["status", JSON.stringify({ ...valid, status: "pending" })],
  ["processedAt", JSON.stringify({ ...valid, processedAt: "yesterday" })],
  ["processedAt", JSON.stringify({ ...valid, processedAt: undefined })],
])("an invalid event is logged with the reason (%s) and skipped", async (reason, value) => {
  await handleOrderProcessed(message(value), orders);
  expect(settle).not.toHaveBeenCalled();
  expect(logError.mock.calls[0]?.[0]).toContain(reason);
});

test("a database failure is thrown, so the event is tried again", async () => {
  settle.mockRejectedValueOnce(new Error("database is down"));
  await expect(handleOrderProcessed(message(JSON.stringify(valid)), orders)).rejects.toThrow("database is down");
});
