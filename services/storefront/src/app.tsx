import { trace } from "@opentelemetry/api";
import { Hono } from "hono";
import { ApiError, getOrder, listProducts, placeOrder } from "./api";
import type { Config } from "./config";
import { ErrorPage, NotFoundPage, OrderPage, ProductsPage } from "./pages";
import { traceRequests } from "./tracing";

export function createApp({ version, catalogUrl, ordersUrl }: Pick<Config, "version" | "catalogUrl" | "ordersUrl">) {
  const app = new Hono();
  app.use(traceRequests);

  app.get("/health", (c) => c.json({ service: "storefront", version }));

  // The storefront has no migrations, connections or consumer to wait for.
  app.get("/ready", (c) => c.json({ ready: true }));

  app.get("/", async (c) => {
    const products = await listProducts(catalogUrl);
    return c.html(<ProductsPage products={products} />);
  });

  app.post("/orders", async (c) => {
    const { productId } = await c.req.parseBody();
    const order = await placeOrder(ordersUrl, String(productId ?? ""));
    trace.getActiveSpan()?.setAttribute("order.id", order.id);
    return c.redirect(`/orders/${order.id}`, 303);
  });

  app.get("/orders/:id", async (c) => {
    trace.getActiveSpan()?.setAttribute("order.id", c.req.param("id"));
    const order = await getOrder(ordersUrl, c.req.param("id"));
    return order ? c.html(<OrderPage order={order} />) : c.notFound();
  });

  app.notFound((c) => c.html(<NotFoundPage />, 404));

  app.onError((error, c) => {
    console.error(error);
    return c.html(<ErrorPage />, error instanceof ApiError ? 502 : 500);
  });

  return app;
}
