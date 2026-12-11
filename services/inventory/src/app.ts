import { Hono } from "hono";
import type { Stock } from "./stock";

type Options = {
  version: string;
  isReady: () => boolean;
  stock: Pick<Stock, "getAvailable">;
};

export function createApp({ version, isReady, stock }: Options) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ service: "inventory", version }));

  app.get("/ready", (c) => (isReady() ? c.json({ ready: true }) : c.json({ ready: false }, 503)));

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
