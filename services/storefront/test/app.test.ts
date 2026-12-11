import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { Order, Product } from "../src/api";
import { createApp } from "../src/app";

const app = createApp({ version: "test", catalogUrl: "http://catalog", ordersUrl: "http://orders" });

const mug: Product = { id: "mug", name: "Mug <large>", description: "Holds coffee", priceCents: 1250, available: 3 };
const order: Order = {
  id: "0b8f3c1e-5c0f-4a53-9d0c-2f1f6a7f2b11",
  productId: "mug",
  quantity: 1,
  status: "pending",
  createdAt: "2026-01-01T12:00:00.000Z",
};

const fetchSpy = spyOn(globalThis, "fetch");
const errorLog = spyOn(console, "error");

beforeEach(() => {
  errorLog.mockImplementation(() => {});
});
afterEach(() => {
  fetchSpy.mockReset();
  errorLog.mockReset();
});

function apiAnswers(body: unknown, status = 200) {
  fetchSpy.mockResolvedValue(Response.json(body, { status }));
}

async function textOf(response: Response, testId: string): Promise<string[]> {
  const texts: string[] = [];
  new HTMLRewriter()
    .on(`[data-testid="${testId}"]`, {
      element: () => void texts.push(""),
      text: (chunk) => void (texts[texts.length - 1] += chunk.text),
    })
    .transform(await response.clone().text());
  return texts.map((text) => text.trim());
}

function buy(productId: string) {
  return app.request("/orders", { method: "POST", body: new URLSearchParams({ productId }) });
}

test("health shows the version", async () => {
  const response = await app.request("/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ service: "storefront", version: "test" });
});

test("ready doesn't depend on other services", async () => {
  const response = await app.request("/ready");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ready: true });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("the home page lists the products", async () => {
  apiAnswers({ products: [mug, { ...mug, id: "pen", name: "Pen", available: 0 }] });
  const response = await app.request("/");

  expect(response.status).toBe(200);
  expect(fetchSpy.mock.calls[0]?.[0]).toBe("http://catalog/products");
  expect(await textOf(response, "product-name")).toEqual(["Mug &lt;large&gt;", "Pen"]);
  expect(await textOf(response, "product-price")).toEqual(["€12.50", "€12.50"]);
  expect(await textOf(response, "product-stock")).toEqual(["3 in stock", "Sold out"]);

  const page = await response.text();
  expect(page).toStartWith("<!DOCTYPE html>");
  expect(page).toContain('data-testid="product-card" data-product-id="mug"');
  expect(page.match(/<button[^>]*>/g)).toEqual([
    '<button data-testid="buy-button">',
    '<button data-testid="buy-button" disabled="">',
  ]);
});

test("buying orders one and redirects to the order", async () => {
  apiAnswers(order, 201);
  const response = await buy("mug");

  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(`/orders/${order.id}`);
  const [url, init] = fetchSpy.mock.calls[0]!;
  expect(url).toBe("http://orders/orders");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(init?.body as string)).toEqual({ productId: "mug", quantity: 1 });
});

test("the order page shows the order", async () => {
  apiAnswers(order);
  const response = await app.request(`/orders/${order.id}`);

  expect(response.status).toBe(200);
  expect(await textOf(response, "order-id")).toEqual([order.id]);
  expect(await textOf(response, "order-product")).toEqual(["mug"]);
  expect(await textOf(response, "order-quantity")).toEqual(["1"]);
  expect(await textOf(response, "order-status")).toEqual(["pending"]);
});

test.each([
  ["pending", true],
  ["confirmed", false],
  ["rejected", false],
] as const)("a %s order reloads the page: %p", async (status, reloads) => {
  apiAnswers({ ...order, status });
  const response = await app.request(`/orders/${order.id}`);
  expect(await textOf(response, "order-status")).toEqual([status]);
  expect((await response.text()).includes('<meta http-equiv="refresh" content="1"')).toBe(reloads);
});

test("an unknown order gives a 404 page", async () => {
  apiAnswers({ error: "Order not found" }, 404);
  const response = await app.request("/orders/nope");
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toContain("text/html");
});

const pages: [string, () => Response | Promise<Response>][] = [
  ["GET /", () => app.request("/")],
  ["POST /orders", () => buy("mug")],
  ["GET /orders/:id", () => app.request(`/orders/${order.id}`)],
];

test.each(pages)("%s gives a 502 page when the API answers with an error", async (_, open) => {
  apiAnswers({ error: "Unavailable" }, 503);
  const response = await open();
  expect(response.status).toBe(502);
  expect(await textOf(response, "error-message")).toHaveLength(1);
});

test.each(pages)("%s gives a 502 page when the API can't be reached", async (_, open) => {
  fetchSpy.mockRejectedValue(new Error("Connection refused"));
  const response = await open();
  expect(response.status).toBe(502);
  expect(await textOf(response, "error-message")).toHaveLength(1);
});
