import { expect, spyOn, test } from "bun:test";
import { createApp } from "../src/app";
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

async function get(path: string, overrides: Partial<typeof dependencies> = {}) {
  const response = await createApp({ ...dependencies, ...overrides }).request(path);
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
