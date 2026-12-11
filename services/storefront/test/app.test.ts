import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Order, Product } from "../src/api";
import { createApp } from "../src/app";
import { registerTracing } from "../src/tracing";

const spans = new InMemorySpanExporter();
registerTracing(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: spans })] }));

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
  spans.reset();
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

describe("tracing", () => {
  const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  const callerSpanId = "00f067aa0ba902b7";
  const traceparent = `00-${traceId}-${callerSpanId}-01`;

  function finished(kind: SpanKind) {
    const found = spans.getFinishedSpans().filter((span) => span.kind === kind);
    expect(found).toHaveLength(1);
    return found[0]!;
  }

  function sentTraceparent(): string | null {
    return new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("traceparent");
  }

  test("a request continues the incoming trace, and the call to catalog passes it on", async () => {
    apiAnswers({ products: [mug] });
    await app.request("/", { headers: { traceparent } });

    const server = finished(SpanKind.SERVER);
    expect(server.name).toBe("GET /");
    expect(server.spanContext().traceId).toBe(traceId);
    expect(server.parentSpanContext?.spanId).toBe(callerSpanId);
    expect(server.attributes).toEqual({
      "http.request.method": "GET",
      "http.route": "/",
      "http.response.status_code": 200,
    });

    const client = finished(SpanKind.CLIENT);
    expect(client.name).toBe("GET /products");
    expect(client.parentSpanContext?.spanId).toBe(server.spanContext().spanId);
    expect(client.attributes).toEqual({
      "server.address": "catalog",
      "http.request.method": "GET",
      "http.response.status_code": 200,
    });
    expect(sentTraceparent()).toBe(`00-${traceId}-${client.spanContext().spanId}-01`);
  });

  test("a request without traceparent starts a new trace", async () => {
    apiAnswers({ products: [] });
    await app.request("/");

    const server = finished(SpanKind.SERVER);
    expect(server.parentSpanContext).toBeUndefined();
    expect(server.spanContext().traceId).not.toBe(traceId);
    expect(sentTraceparent()).toContain(server.spanContext().traceId);
  });

  test("buying passes the trace on to orders, with the order id on both spans", async () => {
    apiAnswers(order, 201);
    await app.request("/orders", {
      method: "POST",
      headers: { traceparent },
      body: new URLSearchParams({ productId: "mug" }),
    });

    const server = finished(SpanKind.SERVER);
    const client = finished(SpanKind.CLIENT);
    expect([server.name, client.name]).toEqual(["POST /orders", "POST /orders"]);
    expect(server.attributes["http.response.status_code"]).toBe(303);
    expect(server.attributes["order.id"]).toBe(order.id);
    expect(client.attributes).toMatchObject({ "server.address": "orders", "order.id": order.id });
    expect(sentTraceparent()).toBe(`00-${traceId}-${client.spanContext().spanId}-01`);
  });

  test("the order page names its span after the route", async () => {
    apiAnswers(order);
    await app.request(`/orders/${order.id}`, { headers: { traceparent } });

    expect(finished(SpanKind.SERVER).name).toBe("GET /orders/:id");
    expect(finished(SpanKind.CLIENT).attributes).toMatchObject({ "http.response.status_code": 200, "order.id": order.id });
  });

  test("a failing call fails both spans", async () => {
    apiAnswers({ error: "Unavailable" }, 503);
    await app.request("/");

    for (const span of [finished(SpanKind.SERVER), finished(SpanKind.CLIENT)]) {
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.status.message).toContain("answered 503");
      expect(span.events.map((event) => event.name)).toEqual(["exception"]);
    }
    expect(finished(SpanKind.SERVER).attributes["http.response.status_code"]).toBe(502);
    expect(finished(SpanKind.CLIENT).attributes["http.response.status_code"]).toBe(503);
  });

  test("an unknown page gets a span named after the method only", async () => {
    await app.request("/nothing");
    const server = finished(SpanKind.SERVER);
    expect(server.name).toBe("GET");
    expect(server.attributes).toEqual({ "http.request.method": "GET", "http.response.status_code": 404 });
  });

  test("health and ready get no spans", async () => {
    await app.request("/health");
    await app.request("/ready");
    expect(spans.getFinishedSpans()).toEqual([]);
  });
});
