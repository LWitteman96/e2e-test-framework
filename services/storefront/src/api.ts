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
  const response = await request(`${catalogUrl}/products`);
  const { products } = await readJson<{ products: Product[] }>(response);
  return products;
}

export async function placeOrder(ordersUrl: string, productId: string): Promise<Order> {
  const response = await request(`${ordersUrl}/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productId, quantity: 1 }),
  });
  return readJson<Order>(response);
}

export async function getOrder(ordersUrl: string, id: string): Promise<Order | null> {
  const response = await request(`${ordersUrl}/orders/${encodeURIComponent(id)}`);
  return response.status === 404 ? null : readJson<Order>(response);
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  } catch (error) {
    throw new ApiError(`${url} can't be reached`, { cause: error });
  }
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
