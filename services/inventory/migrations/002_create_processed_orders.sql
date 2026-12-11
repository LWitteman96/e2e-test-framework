CREATE TABLE inventory.processed_orders (
  order_id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('confirmed', 'rejected')),
  processed_at timestamptz NOT NULL DEFAULT now()
);
