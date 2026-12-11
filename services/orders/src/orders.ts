import type { SQL } from "bun";

export type Order = {
  id: string;
  productId: string;
  quantity: number;
  status: "pending" | "confirmed" | "rejected";
  createdAt: Date;
};

export type OrderStore = {
  add(order: Order): Promise<void>;
  remove(id: string): Promise<void>;
  find(id: string): Promise<Order | undefined>;
  /** Does nothing when the order is unknown or no longer pending. */
  settle(id: string, status: "confirmed" | "rejected"): Promise<void>;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export function postgresOrders(sql: SQL): OrderStore {
  return {
    async add({ id, productId, quantity, status, createdAt }) {
      await sql`
        INSERT INTO orders.orders (id, product_id, quantity, status, created_at)
        VALUES (${id}, ${productId}, ${quantity}, ${status}, ${createdAt})`;
    },
    async remove(id) {
      await sql`DELETE FROM orders.orders WHERE id = ${id}`;
    },
    async find(id) {
      const rows: Order[] = await sql`
        SELECT id, product_id AS "productId", quantity, status, created_at AS "createdAt"
        FROM orders.orders WHERE id = ${id}`;
      return rows[0];
    },
    async settle(id, status) {
      await sql`UPDATE orders.orders SET status = ${status} WHERE id = ${id} AND status = 'pending'`;
    },
  };
}
