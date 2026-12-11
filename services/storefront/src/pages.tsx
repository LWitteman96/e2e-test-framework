import { html, raw } from "hono/html";
import type { PropsWithChildren } from "hono/jsx";
import type { Order, Product } from "./api";
import { styles } from "./styles";

const euros = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

function Layout({ title, reload, children }: PropsWithChildren<{ title: string; reload?: boolean }>) {
  return html`<!DOCTYPE html>${(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {reload && <meta http-equiv="refresh" content="1" />}
        <title>{title}</title>
        <style>{raw(styles)}</style>
      </head>
      <body>
        <header>
          <a href="/">Demo shop</a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  )}`;
}

export function ProductsPage({ products }: { products: Product[] }) {
  return (
    <Layout title="Demo shop">
      <h1>Products</h1>
      <div class="products">
        {products.map((product) => (
          <ProductCard product={product} />
        ))}
      </div>
    </Layout>
  );
}

function ProductCard({ product }: { product: Product }) {
  const soldOut = product.available <= 0;
  return (
    <article class="card" data-testid="product-card" data-product-id={product.id}>
      <h2 data-testid="product-name">{product.name}</h2>
      <p class="description">{product.description}</p>
      <p class="facts">
        <span class="price" data-testid="product-price">
          {euros.format(product.priceCents / 100)}
        </span>
        <span class={soldOut ? "stock sold-out" : "stock"} data-testid="product-stock">
          {soldOut ? "Sold out" : `${product.available} in stock`}
        </span>
      </p>
      <form method="post" action="/orders">
        <input type="hidden" name="productId" value={product.id} />
        <button data-testid="buy-button" disabled={soldOut}>
          Buy
        </button>
      </form>
    </article>
  );
}

export function OrderPage({ order }: { order: Order }) {
  return (
    <Layout title="Your order" reload={order.status === "pending"}>
      <h1>Your order</h1>
      <dl class="card">
        <dt>Status</dt>
        <dd>
          <span class={`status ${order.status}`} data-testid="order-status">
            {order.status}
          </span>
        </dd>
        <dt>Product</dt>
        <dd data-testid="order-product">{order.productId}</dd>
        <dt>Quantity</dt>
        <dd data-testid="order-quantity">{order.quantity}</dd>
        <dt>Order number</dt>
        <dd class="id" data-testid="order-id">
          {order.id}
        </dd>
      </dl>
      <p>
        <a href="/">Back to the products</a>
      </p>
    </Layout>
  );
}

export function NotFoundPage() {
  return (
    <Layout title="Not found">
      <h1>Not found</h1>
      <p>This page or order doesn't exist.</p>
    </Layout>
  );
}

export function ErrorPage() {
  return (
    <Layout title="Something went wrong">
      <h1>Something went wrong</h1>
      <p data-testid="error-message">The shop can't handle this right now. Please try again later.</p>
    </Layout>
  );
}
