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
- `Product` is `{ id, name, description, price, available }`, with `price` in euros. `available` comes from Redis, and from inventory when Redis doesn't have it. A product inventory doesn't know has `available: 0`. If inventory can't be reached, the response is `503`.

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

## Tracing

Every service sends OpenTelemetry traces, so that one purchase becomes one trace across all four services, also through the queue. The e2e run keeps the traces in its record, and the dashboard draws them, after the environment itself is gone.

**Setup.** One file, `src/tracing.ts`, with these exact packages, which are known to work together on Bun:

| Package | Version |
| --- | --- |
| `@opentelemetry/api` | 1.10.0 |
| `@opentelemetry/sdk-trace` | 3.1.2 |
| `@opentelemetry/core` | 3.1.2 |
| `@opentelemetry/resources` | 3.1.2 |
| `@opentelemetry/context-async-hooks` | 3.1.2 |
| `@opentelemetry/exporter-trace-otlp-http` | 0.302.0 |

- Not `@opentelemetry/sdk-trace-base`: that's the older 2.x line, and it doesn't fit `core` 3.x. The 3.x provider is `TracerProvider`, and `BatchSpanProcessor` takes `{ exporter }`.
- Register an `AsyncLocalStorageContextManager` and the `W3CTraceContextPropagator`. Without the context manager, nothing is passed on to the next service.
- The resource has `service.name` (the service's name) and `service.version` (`VERSION`).
- Export with `BatchSpanProcessor` and `scheduledDelayMillis: 500` to `` `${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces` ``. Pass that URL to the exporter yourself: this exporter version doesn't read `OTEL_EXPORTER_OTLP_ENDPOINT`.
- Without `OTEL_EXPORTER_OTLP_ENDPOINT` there's no tracing, and the service works as before.
- On `SIGTERM`, shut the provider down before exiting, but wait at most 2 seconds. When the collector is gone, the shutdown hangs instead of failing.

**Spans.** The dashboard shows these names, so use them exactly.

| What | Kind | Name | Attributes |
| --- | --- | --- | --- |
| Incoming request, except `/health` and `/ready` | server | `GET /products/:id`: the method and the route as written in the code | `http.request.method`, `http.route`, `http.response.status_code` |
| Call to another service | client | `GET /stock/:productId`: the other service's method and route | `server.address` (the other service's name), `http.request.method`, `http.response.status_code` |
| Publishing an event | producer | `publish order.placed` | `messaging.system: "kafka"`, `messaging.destination.name`, `messaging.kafka.message.key` |
| Handling an event | consumer | `process order.placed` | the same three as publishing |
| catalog: finding a product's stock | internal | `stock lookup` | `product.id`, `cache.hit` (true or false) |

- An incoming request continues the trace in its `traceparent` header. A request without one starts a new trace.
- A call to another service sends `traceparent`.
- A published event carries `traceparent` as a Kafka message header. Handling it continues that trace. An event without the header starts a new trace.
- Add `order.id` wherever an order is known, and in inventory `order.status` (`confirmed` or `rejected`) and `stock.available` on `process order.placed`.
- A span fails (status error, with a message) when the request answers 5xx, a call fails or answers 5xx, publishing fails, or an event is invalid. For an invalid event the message is the same reason the log line gives. Record exceptions on the span.
- No spans for database or Redis queries, other than `stock lookup`.
- A request that matches no route gets a span named only by its method, such as `GET`, without `http.route`.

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
| `OTEL_EXPORTER_OTLP_ENDPOINT` | all, optional | `http://otel-collector:4318` |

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
