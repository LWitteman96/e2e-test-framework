import { expect, spyOn, test } from "bun:test";
import { createApp } from "../src/app";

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

async function get(path: string) {
  const response = await app.request(path);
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
