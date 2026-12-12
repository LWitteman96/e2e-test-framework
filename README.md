# e2e-test-framework

AI writes more pull requests than anyone has time to check by hand. Unit tests tell you a service still agrees with itself. They don't tell you it still works with the services around it.

This repo shows a way to check that. It runs every microservice on its latest published build, except the one a pull request changes, which runs the PR's build. Then it tests them together.

```
make up ORDERS=pr-12     # orders from PR 12, everything else on latest
make test
```

The system under test is a small web shop in [`services/`](services/README.md): a storefront and three APIs, with Postgres, Redis and a Kafka-compatible queue (Redpanda). It stands in for services that would normally have their own repos, so they share no code. Everything outside `services/` is the test environment.

The full story, including why I built it and what changes on a real staging cluster, is in the article [Managing AI pull requests across microservices](https://luukwitteman.dev/blog/managing-ai-pull-requests/).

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

Five changes that look fine on their own, all open as example PRs:

- **Orders renames `quantity` to `qty` in an event** ([#2](https://github.com/LWitteman96/e2e-test-framework/pull/2)) and updates its tests. They pass. Inventory no longer understands the event, so every order stays pending.
- **Inventory stops announcing stock for products that are gone** ([#3](https://github.com/LWitteman96/e2e-test-framework/pull/3)), to save some events. Its tests pass. The storefront never hears that the last one was sold and keeps selling it.
- **Catalog returns prices in euros instead of cents** ([#4](https://github.com/LWitteman96/e2e-test-framework/pull/4)). Its tests pass. The storefront still reads `priceCents`, so every price shows as €NaN.
- **Inventory sends `CONFIRMED` instead of `confirmed`** ([#5](https://github.com/LWitteman96/e2e-test-framework/pull/5)), to match an uppercase enum convention. Its tests pass. Orders doesn't recognise the status, so orders stay pending while the stock goes down.
- **Orders renames its topic to `orders.order-placed`** ([#6](https://github.com/LWitteman96/e2e-test-framework/pull/6)), to follow a naming convention. Its tests pass. Inventory still listens on `order.placed`, so no order is ever processed.

In every case the changed service's own tests are green and the e2e run is red. [#1](https://github.com/LWitteman96/e2e-test-framework/pull/1) is a harmless change for comparison, with everything green.

A real system would have schemas on its topics, such as Avro with a compatibility check, which would have stopped #2 earlier. The demo leaves them out to stay small.

## How it works

Every service's image tag defaults to `latest`, and overriding one of them is the whole mechanism. The environment exists twice, with the same tags:

| | Where | Override | For |
| --- | --- | --- | --- |
| [Helm chart](environment/chart) | Any Kubernetes cluster: kind on a laptop or in CI, or a shared staging cluster | `--set orders.image.tag=pr-12` | CI, and anything that should look like production |
| [Compose file](environment/compose.yaml) | Docker on your machine | `ORDERS=pr-12` | The quickest loop while you change a service |

The Makefile hides the difference: `make k8s-up ORDERS=pr-12` and `make up ORDERS=pr-12` do the same thing. The workflows in [`.github/workflows`](.github/workflows) do it for you:

| Workflow | When | Does |
| --- | --- | --- |
| `pull-request.yml` | Every PR | Finds the services it touches, tests and publishes each as `pr-<number>`, then runs e2e with those builds |
| `publish.yml` | Every push to `main` | Tests and publishes every service as `latest` |
| `nightly.yml` | Every night | Runs e2e with everything on `latest` |

Each run gets its own Kubernetes namespace, so several can share a cluster without sharing data. The nightly run is the baseline. When it's red, `main` is broken, and a red PR says nothing about that PR.

### Results

Every run is recorded on the [dashboard](https://lwitteman96.github.io/e2e-test-framework/): how each test went, and exactly which build of each service ran. The tag only says what was asked for, because `latest` is a different build every day. So the record also keeps each image's digest and the commit it was built from. A night that turns red shows which service has a new build since the night before.

Besides its moving tag (`latest` or `pr-<number>`), every published build also gets a tag that never changes: `sha-<commit>`. So any recorded run can be started again with exactly the same builds, also weeks later, by copying its command from the dashboard:

```
make k8s-replay RUN=<run id>     # or make replay RUN=<run id> on Compose
make k8s-test
```

Every test also gets its own trace. The tests send a trace id with each request, and the services pass it on over HTTP and through the queue in the Kafka message headers, using OpenTelemetry. A collector in the environment writes the spans to a file, and the record keeps them before the environment is deleted. The dashboard's **Traces** button draws them, so a red test shows where it went wrong: in [#2](https://github.com/LWitteman96/e2e-test-framework/pull/2) inventory rejects the event, and in [#3](https://github.com/LWitteman96/e2e-test-framework/pull/3) the `stock.changed` that catalog waits for never comes. A real team would send the same spans to a tracing service such as Sentry, with one more exporter in [the collector's config](environment/chart/collector.yaml).

The records are JSON files on the [`results`](../../tree/results) branch, one per run, which GitHub Pages serves together with the [page](dashboard/index.html). It keeps the newest run of each pull request and the last three nightly runs, and deletes older ones. A real project would keep them in a database, with more history.

Every run starts with empty databases and the same [seed data](environment/seed). Each test uses its own product, so they run in parallel.

## Run it yourself

You need Docker, [Bun](https://bun.sh) and Make. For Kubernetes also [kind](https://kind.sigs.k8s.io), [Helm](https://helm.sh) and kubectl.

```
make install             # packages for every service and the tests
cd tests && bunx playwright install chromium && cd ..
```

**On kind**, the way CI runs it:

```
make cluster             # once
make k8s-up              # everything on latest
make k8s-test
make k8s-open            # browse the shop on http://localhost:3000
make k8s-down            # or make cluster-down to remove the cluster too
```

To test your working copy of one service against the latest of the rest:

```
make build-orders
make k8s-up ORDERS=local
make k8s-test
```

The same against a real cluster, in its own namespace and with requests and limits:

```
make k8s-up ENV=staging KUBE_CONTEXT=my-cluster NAMESPACE=e2e-nightly
make k8s-test KUBE_CONTEXT=my-cluster NAMESPACE=e2e-nightly
```

**On Compose**, which needs ports 3000 to 3003 and 19092 free: `make up`, `make test` and `make down`, with the same tags.

Any published build can also be picked by its commit, such as `make k8s-up ORDERS=sha-5223cf9`.

`make k8s-versions` and `make versions` ask each service which build it's running. `make k8s-logs` and `make logs` show their logs.

## Limits

- It catches what the tests cover. It's a safety net under code review, not a replacement for it.
- A PR is tested against `latest`, not against other open PRs.
- PRs from forks can't publish images, so the workflow only works for branches in this repo.
- It runs on GitHub's runners only because the services are tiny: the whole shop uses about 270 MB. A real system won't fit on a CI runner. Run the environment in your dev or staging cluster instead, and let CI trigger the tests there. The chart's staging values and a namespace per run are meant for that.
- The staging setup is tested on kind with the staging values, not on a real shared cluster.
- Postgres, Redis and Redpanda keep their data in the container. That's right for a run that's thrown away afterwards, and wrong for anything else.
- The shop is simplified. For example, if the queue accepts an order but its answer gets lost, orders drops the order while inventory still lowers the stock. A real shop would use an outbox table.
