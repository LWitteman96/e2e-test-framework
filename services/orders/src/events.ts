import { isUuid, type OrderStore } from "./orders";

export type OrderPlaced = {
  orderId: string;
  productId: string;
  quantity: number;
  placedAt: string;
};

export type OrderProcessed = {
  orderId: string;
  status: "confirmed" | "rejected";
  processedAt: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Throws an error with the reason when the message isn't a valid event. */
export function parseOrderProcessed(message: string): OrderProcessed {
  const event = JSON.parse(message);
  if (typeof event !== "object" || event === null) throw new Error("not an object");

  const { orderId, status, processedAt } = event;
  if (!isUuid(orderId)) throw new Error("orderId is not a UUID");
  if (status !== "confirmed" && status !== "rejected") throw new Error("status is not confirmed or rejected");
  if (typeof processedAt !== "string" || !ISO_DATE.test(processedAt) || Number.isNaN(Date.parse(processedAt))) {
    throw new Error("processedAt is not an ISO 8601 date");
  }
  return { orderId, status, processedAt };
}

export async function handleOrderProcessed(message: string, orders: OrderStore) {
  let event: OrderProcessed;
  try {
    event = parseOrderProcessed(message);
  } catch (error) {
    console.error(`Skipped an invalid order.processed event: ${error}. Event: ${message}`);
    return;
  }
  // A failure here is thrown, so that the consumer tries the event again.
  await orders.settle(event.orderId, event.status);
}
