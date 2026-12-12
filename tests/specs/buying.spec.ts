import { expect, test } from "./fixtures";
import { expectStock, placeOrder, product, settledStatus, stockInInventory } from "./shop";

test("buying a product confirms the order and lowers the stock", async ({ page }) => {
  await expectStock(page, "mug", "10 in stock");
  await product(page, "mug").getByTestId("buy-button").click();

  await expect(page.getByTestId("order-product")).toContainText("mug", { ignoreCase: true });
  await expect(page.getByTestId("order-status")).toHaveText("confirmed");
  await expectStock(page, "mug", "9 in stock");
});

test("buying the last one shows the product as sold out", async ({ page }) => {
  await expectStock(page, "poster", "1 in stock");
  await product(page, "poster").getByTestId("buy-button").click();

  await expect(page.getByTestId("order-status")).toHaveText("confirmed");
  await expectStock(page, "poster", "Sold out");
  await expect(product(page, "poster").getByTestId("buy-button")).toBeDisabled();
});

test("an order for more than the stock is rejected and leaves the stock alone", async ({ page, request }) => {
  const orderId = await placeOrder(request, "lamp", 4);

  expect(await settledStatus(request, orderId)).toBe("rejected");
  await page.goto(`/orders/${orderId}`);
  await expect(page.getByTestId("order-status")).toHaveText("rejected");
  expect(await stockInInventory(request, "lamp")).toBe(3);
});

test("two buyers can't both get the last one", async ({ request }) => {
  const orderIds = await Promise.all([placeOrder(request, "notebook", 1), placeOrder(request, "notebook", 1)]);
  const statuses = await Promise.all(orderIds.map((id) => settledStatus(request, id)));

  expect(statuses.sort()).toEqual(["confirmed", "rejected"]);
  expect(await stockInInventory(request, "notebook")).toBe(0);
});

test("the shop shows the price from the catalog", async ({ page }) => {
  await page.goto("/");
  await expect(product(page, "plant").getByTestId("product-price")).toHaveText("€18.00");
});

test("a product without stock can't be bought", async ({ page }) => {
  await expectStock(page, "headphones", "Sold out");
  await expect(product(page, "headphones").getByTestId("buy-button")).toBeDisabled();
});
