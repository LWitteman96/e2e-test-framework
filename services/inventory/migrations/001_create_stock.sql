CREATE TABLE inventory.stock (
  product_id text PRIMARY KEY,
  available integer NOT NULL CHECK (available >= 0)
);
