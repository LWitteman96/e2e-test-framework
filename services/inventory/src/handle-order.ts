import { type OrderPlaced, type OrderProcessed, parseOrderPlaced, type StockChanged } from "./events";
import type { Stock } from "./stock";

export type Publish = (
  topic: "order.processed" | "stock.changed",
  key: string,
  event: OrderProcessed | StockChanged,
) => Promise<void>;

export async function handleOrderPlaced(message: string, stock: Pick<Stock, "processOrder">, publish: Publish) {
  let order: OrderPlaced;
  try {
    order = parseOrderPlaced(message);
  } catch (error) {
    console.error(`Skipped an invalid order.placed event: ${(error as Error).message}`);
    return;
  }
  const { orderId, productId } = order;
  const { status, processedAt, available } = await stock.processOrder(order);

  // A repeated event is published again too: the service may have died after the
  // commit but before publishing. It carries the current stock, because the stock
  // from back then would overwrite newer values in the catalog.
  if (status === "confirmed" && available !== null) {
    await publish("stock.changed", productId, { productId, available, changedAt: new Date().toISOString() });
  }
  await publish("order.processed", orderId, { orderId, status, processedAt: processedAt.toISOString() });
}
