import { context, propagation, SpanKind } from "@opentelemetry/api";
import { Hono } from "hono";
import { routePath } from "hono/route";
import type { Stock } from "./stock";
import { fail, tracer } from "./tracing";

type Options = {
  version: string;
  isReady: () => boolean;
  stock: Pick<Stock, "getAvailable">;
};

export function createApp({ version, isReady, stock }: Options) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ service: "inventory", version }));

  app.get("/ready", (c) => (isReady() ? c.json({ ready: true }) : c.json({ ready: false }, 503)));

  app.use(async (c, next) => {
    const parent = propagation.extract(context.active(), c.req.header());
    const method = c.req.method;
    const attributes = { "http.request.method": method };

    await tracer.startActiveSpan(method, { kind: SpanKind.SERVER, attributes }, parent, async (span) => {
      const ownRoute = routePath(c);
      await next();
      // The route is only known once a handler has matched it.
      const route = routePath(c, -1);
      if (route !== ownRoute) span.updateName(`${method} ${route}`).setAttribute("http.route", route);
      span.setAttribute("http.response.status_code", c.res.status);
      if (c.res.status >= 500) fail(span, c.error ?? `HTTP ${c.res.status}`);
      span.end();
    });
  });

  app.get("/stock/:productId", async (c) => {
    const productId = c.req.param("productId");
    const available = await stock.getAvailable(productId);
    if (available === null) return c.json({ error: "Product not found" }, 404);
    return c.json({ productId, available });
  });

  app.notFound((c) => c.json({ error: "Not found" }, 404));

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Internal server error" }, 500);
  });

  return app;
}
