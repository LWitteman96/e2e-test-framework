import { expect, type APIRequestContext, type Page } from "@playwright/test";

const ORDERS_URL = process.env.ORDERS_URL ?? "http://127.0.0.1:3002";
const INVENTORY_URL = process.env.INVENTORY_URL ?? "http://127.0.0.1:3003";

export const product = (page: Page, id: string) =>
  page.locator(`[data-testid="product-card"][data-product-id="${id}"]`);

/** Reloads the shop until the product shows this stock. It travels through the queue and the cache first. */
export async function expectStock(page: Page, id: string, text: string) {
  await expect(async () => {
    await page.goto("/");
    await expect(product(page, id).getByTestId("product-stock")).toHaveText(text, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

export async function placeOrder(request: APIRequestContext, productId: string, quantity: number) {
  const response = await request.post(`${ORDERS_URL}/orders`, { data: { productId, quantity } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Waits for inventory's verdict on an order. */
export async function settledStatus(request: APIRequestContext, orderId: string) {
  let status = "";
  await expect
    .poll(async () => {
      const order = await (await request.get(`${ORDERS_URL}/orders/${orderId}`)).json();
      return (status = order.status);
    }, { message: `order ${orderId} should leave "pending"` })
    .not.toBe("pending");
  return status;
}

export async function stockInInventory(request: APIRequestContext, productId: string) {
  const response = await request.get(`${INVENTORY_URL}/stock/${productId}`);
  return ((await response.json()) as { available: number }).available;
}
