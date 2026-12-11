CREATE TABLE orders.orders (
  id uuid PRIMARY KEY,
  product_id text NOT NULL,
  quantity integer NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL
);
