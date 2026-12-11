export type StockChanged = {
  productId: string;
  available: number;
  changedAt: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Throws an error with the reason when the message isn't a valid event. */
export function parseStockChanged(message: string): StockChanged {
  const event = JSON.parse(message);
  if (typeof event !== "object" || event === null) {
    throw new Error("not an object");
  }
  const { productId, available, changedAt } = event;
  if (typeof productId !== "string" || productId === "") {
    throw new Error("productId must be a non-empty string");
  }
  if (!Number.isInteger(available) || available < 0) {
    throw new Error("available must be a whole number, 0 or higher");
  }
  if (
    typeof changedAt !== "string" ||
    !ISO_DATE.test(changedAt) ||
    Number.isNaN(Date.parse(changedAt))
  ) {
    throw new Error("changedAt must be an ISO 8601 date");
  }
  return { productId, available, changedAt };
}
