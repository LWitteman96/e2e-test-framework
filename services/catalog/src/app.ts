import { Hono } from "hono";
import type { ProductRow, Products } from "./products";
import { InventoryUnavailable, type Stock } from "./stock";

type Dependencies = {
  version: string;
  isReady: () => boolean;
  products: Products;
  stock: Pick<Stock, "available">;
};

export function createApp({ version, isReady, products, stock }: Dependencies) {
  const app = new Hono();

  const withStock = async (product: ProductRow) => ({
    ...product,
    available: await stock.available(product.id),
  });

  app.get("/health", (c) => c.json({ service: "catalog", version }));

  app.get("/ready", (c) => {
    const ready = isReady();
    return c.json({ ready }, ready ? 200 : 503);
  });

  app.get("/products", async (c) => {
    const rows = await products.list();
    return c.json({ products: await Promise.all(rows.map(withStock)) });
  });

  app.get("/products/:id", async (c) => {
    const row = await products.find(c.req.param("id"));
    if (!row) return c.json({ error: "Product not found" }, 404);
    return c.json(await withStock(row));
  });

  app.notFound((c) => c.json({ error: "Not found" }, 404));

  app.onError((error, c) => {
    console.error(error);
    if (error instanceof InventoryUnavailable) {
      return c.json({ error: error.message }, 503);
    }
    return c.json({ error: "Internal server error" }, 500);
  });

  return app;
}
