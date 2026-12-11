import { SpanKind } from "@opentelemetry/api";
import type { StockChanged } from "./stock-changed";
import { inSpan, traceHeaders } from "./tracing";

const TTL_SECONDS = "300";

export class InventoryUnavailable extends Error {}

export type Redis = { send(command: string, args: string[]): Promise<any> };
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type Stock = ReturnType<typeof createStock>;

export function createStock(redis: Redis, inventoryUrl: string, fetch: Fetch) {
  async function fromInventory(productId: string): Promise<number | null> {
    const url = `${inventoryUrl}/stock/${encodeURIComponent(productId)}`;
    const attributes = { "server.address": "inventory", "http.request.method": "GET" };
    try {
      return await inSpan("GET /stock/:productId", { kind: SpanKind.CLIENT, attributes }, async (span) => {
        const response = await fetch(url, {
          headers: traceHeaders(),
          signal: AbortSignal.timeout(2000),
        });
        span.setAttribute("http.response.status_code", response.status);
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Inventory answered ${response.status}`);
        const { available } = (await response.json()) as { available: unknown };
        if (!Number.isInteger(available)) throw new Error("Invalid answer from inventory");
        return available as number;
      });
    } catch (error) {
      throw new InventoryUnavailable("Inventory can't be reached", {
        cause: error,
      });
    }
  }

  return {
    available: (productId: string) =>
      inSpan("stock lookup", { attributes: { "product.id": productId } }, async (span) => {
        const key = `stock:${productId}`;
        const cached = await redis.send("GET", [key]);
        span.setAttribute("cache.hit", cached !== null);
        if (cached !== null) return Number(cached);

        const available = await fromInventory(productId);
        // Not cached: no event announces that inventory starts to know a product.
        if (available === null) return 0;

        // NX, because a stock.changed event may have written a newer value
        // since the read above.
        await redis.send("SET", [key, `${available}`, "NX", "EX", TTL_SECONDS]);
        return available;
      }),

    async update({ productId, available }: StockChanged) {
      const key = `stock:${productId}`;
      await redis.send("SET", [key, `${available}`, "EX", TTL_SECONDS]);
    },
  };
}
