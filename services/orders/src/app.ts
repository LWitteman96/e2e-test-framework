import { propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { Hono } from "hono";
import { matchedRoutes } from "hono/route";
import type { OrderPlaced } from "./events";
import { isUuid, type Order, type OrderStore } from "./orders";
import { tracer } from "./tracing";

type Dependencies = {
  version: string;
  orders: OrderStore;
  publishOrderPlaced(event: OrderPlaced): Promise<void>;
  isReady(): boolean;
};

export function createApp({ version, orders, publishOrderPlaced, isReady }: Dependencies) {
  const app = new Hono();

  app.use(async (c, next) => {
    if (c.req.path === "/health" || c.req.path === "/ready") return next();
    const parent = propagation.extract(ROOT_CONTEXT, c.req.header());
    const attributes = { "http.request.method": c.req.method };
    await tracer.startActiveSpan(c.req.method, { kind: SpanKind.SERVER, attributes }, parent, async (span) => {
      await next(); // Hono catches what the handler throws and sets c.error.
      // This middleware matches every path as method "ALL". A request no route matches keeps the name "GET".
      const route = matchedRoutes(c).findLast((matched) => matched.method !== "ALL")?.path;
      if (route) {
        span.updateName(`${c.req.method} ${route}`);
        span.setAttribute("http.route", route);
      }
      span.setAttribute("http.response.status_code", c.res.status);
      if (c.error) span.recordException(c.error);
      if (c.res.status >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: c.error?.message ?? `answered ${c.res.status}` });
      }
      span.end();
    });
  });

  app.get("/health", (c) => c.json({ service: "orders", version }));

  app.get("/ready", (c) => (isReady() ? c.json({ ready: true }) : c.json({ ready: false }, 503)));

  app.post("/orders", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { productId?: unknown; quantity?: unknown } | null;
    const productId = body?.productId;
    const quantity = body?.quantity;
    if (typeof productId !== "string" || productId === "") {
      return c.json({ error: "productId is required" }, 400);
    }
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return c.json({ error: "quantity must be a whole number from 1 to 100" }, 400);
    }

    const order: Order = { id: crypto.randomUUID(), productId, quantity, status: "pending", createdAt: new Date() };
    trace.getActiveSpan()?.setAttribute("order.id", order.id);
    // Stored before publishing, because order.processed can arrive within milliseconds.
    await orders.add(order);
    try {
      await publishOrderPlaced({ orderId: order.id, productId, quantity, placedAt: order.createdAt.toISOString() });
    } catch (error) {
      console.error(`Could not publish order.placed for order ${order.id}: ${error}`);
      await orders.remove(order.id);
      return c.json({ error: "The order could not be placed, try again later" }, 503);
    }
    console.log(`Placed order ${order.id}: ${quantity} x ${productId}`);
    return c.json(order, 201);
  });

  app.get("/orders/:id", async (c) => {
    const id = c.req.param("id");
    if (isUuid(id)) trace.getActiveSpan()?.setAttribute("order.id", id);
    const order = isUuid(id) ? await orders.find(id) : undefined;
    return order ? c.json(order) : c.json({ error: "Order not found" }, 404);
  });

  app.notFound((c) => c.json({ error: "Not found" }, 404));

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Internal server error" }, 500);
  });

  return app;
}
