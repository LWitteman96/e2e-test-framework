# e2e-test-framework

AI writes more pull requests than anyone has time to check by hand. Unit tests tell you a service still agrees with itself. They don't tell you it still works with the services around it.

This repo shows a way to check that. It runs every microservice on its latest published build, except the one a pull request changes, which runs the PR's build. Then it tests them together.

```
make up ORDERS=pr-12     # orders from PR 12, everything else on latest
make test
```

The system under test is a small web shop in [`services/`](services/README.md): a storefront and three APIs, with Postgres, Redis and a Kafka-compatible queue (Redpanda). It stands in for services that would normally have their own repos, so they share no code. Everything outside `services/` is the test environment.

## The shop

![The storefront calls orders and catalog over HTTP. Orders, inventory and catalog exchange events through Redpanda. Each service has its own Postgres schema, and catalog caches stock in Redis.](docs/system-design.png)

When someone buys a product:

1. The storefront sends the order to **orders**, which stores it as `pending`.
2. Orders publishes `order.placed`.
3. **Inventory** picks it up and, if there's enough stock, lowers it.
4. Inventory publishes `order.processed` with the outcome, and `stock.changed` if the stock went down.
5. Orders confirms or rejects the order, and **catalog** writes the new stock to its cache.

The storefront only sees the result of all that: an order's status, and how many are left. A change to any service or event along the way can break it. There's one Postgres server, but every service has its own schema and never reads another's.

The full contract, with every endpoint, event and table, is in [`services/README.md`](services/README.md). The diagram's source is [`docs/system-design.excalidraw`](docs/system-design.excalidraw).

## Why unit tests aren't enough

Two changes that look fine on their own, both open as example PRs:

- **Orders renames `quantity` to `qty` in an event** ([#2](https://github.com/LWitteman96/e2e-test-framework/pull/2)) and updates its tests. They pass. Inventory no longer understands the event, so every order stays pending.
- **Inventory stops announcing stock for products that are gone** ([#3](https://github.com/LWitteman96/e2e-test-framework/pull/3)), to save some events. Its tests pass. The storefront never hears that the last one was sold and keeps selling it.

In both cases the changed service's own tests are green and the e2e run is red. [#1](https://github.com/LWitteman96/e2e-test-framework/pull/1) is a harmless change for comparison, with everything green.

## How it works

Every image tag in [`environment/compose.yaml`](environment/compose.yaml) is a variable that defaults to `latest`:

```yaml
image: ${REGISTRY}/orders:${ORDERS:-latest}
```

Setting one of them is the whole mechanism. The workflows in [`.github/workflows`](.github/workflows) do it for you:

| Workflow | When | Does |
| --- | --- | --- |
| `pull-request.yml` | Every PR | Finds the services it touches, tests and publishes each as `pr-<number>`, then runs e2e with those builds |
| `publish.yml` | Every push to `main` | Tests and publishes every service as `latest` |
| `nightly.yml` | Every night | Runs e2e with everything on `latest` |

The nightly run is the baseline. When it's red, `main` is broken, and a red PR says nothing about that PR.

Every run starts with empty databases and the same [seed data](environment/seed). Each test uses its own product, so they run in parallel.

## Run it yourself

You need Docker, [Bun](https://bun.sh) and Make, and ports 3000 to 3003 and 19092 free.

```
make install             # packages for every service and the tests
cd tests && bunx playwright install chromium && cd ..

make build               # build every service from your working copy
make up ALL=local        # start the shop on http://localhost:3000
make test
make down
```

To test one changed service against the latest of the rest:

```
make build-orders
make up ORDERS=local
make test
```

`make versions` asks each service which build it's running. `make logs` shows their logs.

## Limits

- It catches what the tests cover. It's a safety net under code review, not a replacement for it.
- A PR is tested against `latest`, not against other open PRs.
- PRs from forks can't publish images, so the workflow only works for branches in this repo.
- The shop is simplified. For example, if the queue accepts an order but its answer gets lost, orders drops the order while inventory still lowers the stock. A real shop would use an outbox table.
