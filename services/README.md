# Services

A small web shop: a storefront and three APIs. They stand in for services that would normally live in separate repos, so **they share no code**. Each one keeps its own copy of the event shapes it uses.

| Service | Port | Does | Needs |
| --- | --- | --- | --- |
| `storefront` | 3000 | Server-rendered shop pages | catalog, orders |
| `catalog` | 3001 | Products, with their stock cached in Redis | Postgres, Redis, Redpanda, inventory |
| `orders` | 3002 | Takes orders | Postgres, Redpanda |
| `inventory` | 3003 | Owns the stock, confirms or rejects orders | Postgres, Redpanda |

## What happens when someone buys something

1. The storefront sends `POST /orders` to orders, which stores the order as `pending` and publishes `order.placed`.
2. Inventory consumes it. With enough stock it lowers the stock and publishes `stock.changed`. Either way it publishes `order.processed`.
3. Catalog consumes `stock.changed` and writes the new stock to its cache.
4. Orders consumes `order.processed` and sets the order to `confirmed` or `rejected`.

## Events

JSON values on Redpanda (Kafka API). One partition per topic. Dates are ISO 8601 strings.

| Topic | Key | Value | From | To |
| --- | --- | --- | --- | --- |
| `order.placed` | `orderId` | `{ orderId, productId, quantity, placedAt }` | orders | inventory |
| `order.processed` | `orderId` | `{ orderId, status: "confirmed" \| "rejected", processedAt }` | inventory | orders |
| `stock.changed` | `productId` | `{ productId, available, changedAt }` | inventory | catalog |

- The consumer group is the service's name. Consumers start from the beginning of the topic.
- A service creates every topic it uses at startup, if it doesn't exist yet.
- Delivery is at least once, so handling the same event twice must have no extra effect.
- A consumer validates each event. An invalid one is logged as an error with the reason, then skipped. It never crashes or blocks the consumer.

## HTTP

Errors are `{ "error": "<message>" }` with a fitting status code.

**catalog**
- `GET /products` → `200 { products: Product[] }`, ordered by name
- `GET /products/:id` → `200 Product`, or `404`
- `Product` is `{ id, name, description, priceCents, available }`. `available` comes from Redis, and from inventory when Redis doesn't have it. A product inventory doesn't know has `available: 0`. If inventory can't be reached, the response is `503`.

**orders**
- `POST /orders` with `{ productId, quantity }` → `201 Order`. `400` when `productId` is empty or `quantity` isn't a whole number from 1 to 100. `503` when the event can't be published, and then no order is kept.
- `GET /orders/:id` → `200 Order`, or `404` (also for an id that isn't a UUID)
- `Order` is `{ id, productId, quantity, status: "pending" | "confirmed" | "rejected", createdAt }`

**inventory**
- `GET /stock/:productId` → `200 { productId, available }`, or `404`

**storefront**

| Page | `data-testid` on it |
| --- | --- |
| `GET /` | `product-card` (also has `data-product-id`), containing `product-name`, `product-price`, `product-stock` and `buy-button` |
| `POST /orders` (form) | Redirects with `303` to `/orders/:id` |
| `GET /orders/:id` | `order-id`, `order-product`, `order-quantity`, `order-status` |

- `product-stock` reads `<n> in stock` or `Sold out`. `buy-button` buys one, and is disabled when sold out.
- `order-status` reads `pending`, `confirmed` or `rejected`. The page reloads itself every second while it's `pending`.
- `GET /orders/:id` gives a `404` page for an unknown order. If an API fails, the page has status `502` and an element `error-message`.

**Every service**
- `GET /health` → `200 { service, version }` as soon as the process listens. `version` is the `VERSION` environment variable, `dev` by default. It shows which build is running.
- `GET /ready` → `200 { ready: true }` once migrations have run, its own connections are up and its consumer has joined its group. `503 { ready: false }` before that. It doesn't check other services.

## Configuration

Only environment variables. A service exits with a clear message when a required one is missing.

| Variable | Used by | Example |
| --- | --- | --- |
| `PORT` | all, defaults to the port above | `3001` |
| `VERSION` | all, optional | `pr-12` |
| `DATABASE_URL` | catalog, orders, inventory | `postgres://shop:shop@postgres:5432/shop` |
| `KAFKA_BROKERS` | catalog, orders, inventory (comma-separated) | `redpanda:9092` |
| `REDIS_URL` | catalog | `redis://redis:6379` |
| `INVENTORY_URL` | catalog | `http://inventory:3003` |
| `CATALOG_URL`, `ORDERS_URL` | storefront | `http://catalog:3001` |

## Database

One Postgres database with a schema per service, named after it. A service only touches its own schema. It runs its own migrations at startup, from numbered files in `migrations/`. It ships no data: the environment seeds these tables after the services are ready.

| Table | Columns |
| --- | --- |
| `catalog.products` | `id text` primary key, `name text`, `description text`, `price_cents integer` |
| `inventory.stock` | `product_id text` primary key, `available integer`, never below 0 |
| `orders.orders` | `id uuid` primary key, `product_id text`, `quantity integer`, `status text`, `created_at timestamptz` |

A service may add tables of its own, such as one for events it has already handled.

## Each service's folder

TypeScript on Bun with Hono. No workspace and no shared packages: every folder has its own `package.json`, `bun.lock`, `tsconfig.json`, `Dockerfile` and `.dockerignore`, and builds with `docker build services/<name>`. CI builds every image for both amd64 and arm64.

- `bun run start`, `bun run typecheck` and `bun test` all work inside the folder.
- `bun test` needs no Docker and no network.
- The image runs as a non-root user and stops cleanly on `SIGTERM`.
