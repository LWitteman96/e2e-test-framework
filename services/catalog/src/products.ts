import type { SQL } from "bun";

export type ProductRow = {
  id: string;
  name: string;
  description: string;
  price: number;
};

export type Products = {
  list(): Promise<ProductRow[]>;
  find(id: string): Promise<ProductRow | undefined>;
};

export function createProducts(sql: SQL): Products {
  return {
    list: () => sql`
      SELECT id, name, description, (price_cents / 100.0)::float8 AS price
      FROM catalog.products ORDER BY name`,
    find: async (id) => {
      const rows = await sql`
        SELECT id, name, description, (price_cents / 100.0)::float8 AS price
        FROM catalog.products WHERE id = ${id}`;
      return rows[0];
    },
  };
}
