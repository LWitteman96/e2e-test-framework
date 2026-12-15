export type OrderPlaced = {
  orderId: string;
  productId: string;
  quantity: number;
  placedAt: string;
};

export type OrderProcessed = {
  orderId: string;
  status: "CONFIRMED" | "REJECTED";
  processedAt: string;
};

export type StockChanged = {
  productId: string;
  available: number;
  changedAt: string;
};

/** Throws an error with the reason when the message isn't a valid `order.placed`. */
export function parseOrderPlaced(message: string): OrderPlaced {
  const event = JSON.parse(message);
  if (typeof event !== "object" || event === null) throw new Error("not a JSON object");

  const { orderId, productId, quantity, placedAt } = event;
  if (!isId(orderId)) throw new Error("orderId must be a non-empty string");
  if (!isId(productId)) throw new Error("productId must be a non-empty string");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new Error("quantity must be a whole number from 1 to 100");
  }
  if (typeof placedAt !== "string" || !isoDate.test(placedAt) || Number.isNaN(Date.parse(placedAt))) {
    throw new Error("placedAt must be an ISO 8601 date");
  }
  return { orderId, productId, quantity, placedAt };
}

const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

// Postgres can't store a NUL character, so such an id would fail on every retry
// and block the consumer.
function isId(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !value.includes("\0");
}
