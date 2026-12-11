import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { handleMessage } from "../src/consumer";

const valid = {
  productId: "mug",
  available: 3,
  changedAt: "2026-01-02T03:04:05.678Z",
};

const errorLog = spyOn(console, "error");
beforeEach(() => void errorLog.mockReset());
afterEach(() => void errorLog.mockReset());

test("a valid event updates the stock", async () => {
  const update = mock(async () => {});
  await handleMessage(JSON.stringify(valid), { update });
  expect(update).toHaveBeenCalledWith(valid);
});

test.each([
  ["JSON", "{"],
  ["an object", "null"],
  ["productId", JSON.stringify({ ...valid, productId: "" })],
  ["available", JSON.stringify({ ...valid, available: -1 })],
  ["available", JSON.stringify({ ...valid, available: "3" })],
  ["changedAt", JSON.stringify({ ...valid, changedAt: "yesterday" })],
])("an event with an invalid part (%s) is logged and skipped", async (reason, message) => {
  const update = mock(async () => {});
  await handleMessage(message, { update });
  expect(update).not.toHaveBeenCalled();
  expect(errorLog.mock.calls[0]?.[0]).toContain(reason);
});

test("a failed update is passed on, so Kafka delivers the event again", async () => {
  const update = async () => { throw new Error("Redis is down"); };
  await expect(handleMessage(JSON.stringify(valid), { update })).rejects.toThrow("Redis is down");
});
