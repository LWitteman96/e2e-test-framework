import type { Span } from "@opentelemetry/api";
import { traceCall } from "./tracing";

export type Product = {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  available: number;
};

export type Order = {
  id: string;
  productId: string;
  quantity: number;
  status: "pending" | "confirmed" | "rejected";
  createdAt: string;
};

/** Another service couldn't be reached or gave an answer we can't use. */
export class ApiError extends Error {}

export async function listProducts(catalogUrl: string): Promise<Product[]> {
  return traceCall("catalog", "GET /products", async (headers, span) => {
    const response = await request(span, `${catalogUrl}/products`, { headers });
    const { products } = await readJson<{ products: Product[] }>(response);
    return products;
  });
}

export async function placeOrder(ordersUrl: string, productId: string): Promise<Order> {
  return traceCall("orders", "POST /orders", async (headers, span) => {
    headers.set("content-type", "application/json");
    const body = JSON.stringify({ productId, quantity: 1 });
    const response = await request(span, `${ordersUrl}/orders`, { method: "POST", headers, body });
    const order = await readJson<Order>(response);
    span.setAttribute("order.id", order.id);
    return order;
  });
}

export async function getOrder(ordersUrl: string, id: string): Promise<Order | null> {
  return traceCall("orders", "GET /orders/:id", async (headers, span) => {
    span.setAttribute("order.id", id);
    const response = await request(span, `${ordersUrl}/orders/${encodeURIComponent(id)}`, { headers });
    return response.status === 404 ? null : readJson<Order>(response);
  });
}

async function request(span: Span, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  } catch (error) {
    throw new ApiError(`${url} can't be reached`, { cause: error });
  }
  span.setAttribute("http.response.status_code", response.status);
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.text();
  if (!response.ok) throw new ApiError(`${response.url} answered ${response.status}: ${body}`);
  try {
    return JSON.parse(body) as T;
  } catch (error) {
    throw new ApiError(`${response.url} didn't answer with JSON`, { cause: error });
  }
}
