import type { SQL } from "bun";
import type { OrderPlaced, OrderProcessed } from "./events";

export type Outcome = {
  status: OrderProcessed["status"];
  processedAt: Date;
  /** The product's stock right now, or null when inventory doesn't know the product. */
  available: number | null;
};

export type Stock = ReturnType<typeof createStock>;

export function createStock(sql: SQL) {
  async function getAvailable(productId: string, db: SQL = sql): Promise<number | null> {
    const [row] = await db`SELECT available FROM inventory.stock WHERE product_id = ${productId}`;
    return row?.available ?? null;
  }

  /** Decides an order once. For an order it has seen before, it returns the recorded outcome. */
  function processOrder({ orderId, productId, quantity }: OrderPlaced): Promise<Outcome> {
    return sql.begin(async (tx) => {
      // Claiming the order first makes a second delivery wait for this transaction.
      const claimed = await tx`
        INSERT INTO inventory.processed_orders (order_id, status) VALUES (${orderId}, 'rejected')
        ON CONFLICT DO NOTHING RETURNING order_id`;

      if (claimed.length > 0) {
        // The check and the update are one statement, so two orders can't both take the last item.
        const lowered = await tx`
          UPDATE inventory.stock SET available = available - ${quantity}
          WHERE product_id = ${productId} AND available >= ${quantity} RETURNING available`;
        if (lowered.length > 0) {
          await tx`UPDATE inventory.processed_orders SET status = 'confirmed' WHERE order_id = ${orderId}`;
        }
      }

      const [order] = await tx`
        SELECT status, processed_at FROM inventory.processed_orders WHERE order_id = ${orderId}`;
      return {
        status: order.status,
        processedAt: order.processed_at,
        available: await getAvailable(productId, tx),
      };
    });
  }

  return { getAvailable, processOrder };
}
