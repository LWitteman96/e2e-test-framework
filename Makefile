# Run the shop with any mix of builds, then test it. CI runs these same commands.
#
#   make install                install every folder's packages, once
#   make up                     every service on its latest published build
#   make up ORDERS=pr-12        orders on the build from PR 12, the rest on latest
#   make build-orders           build your working copy as orders:local
#   make up ORDERS=local        ... and run it against the latest of the rest
#   make up ALL=local           every service on your working copy
#   make test                   run the e2e tests against what is up
#   make replay RUN=<id>        start exactly the builds a recorded run used
#   make down                   remove everything, data included
#
# The same on Kubernetes, with the chart in environment/chart:
#
#   make cluster                create a kind cluster
#   make k8s-up ORDERS=pr-12    the tags work as above
#   make k8s-test
#   make k8s-record             what ran and how it went, as JSON
#   make k8s-replay RUN=<id>    start exactly the builds a recorded run used
#   make k8s-open               browse the shop on http://localhost:3000
#   make k8s-down               remove this run, keep the cluster
#   make cluster-down
#
# A run lives in its own namespace, so several fit next to each other. Any cluster
# you have a kubectl context for will do:
#
#   make k8s-up ENV=staging KUBE_CONTEXT=my-cluster NAMESPACE=e2e-nightly

SERVICES := storefront catalog orders inventory

export REGISTRY   ?= ghcr.io/lwitteman96/e2e-test-framework
ALL               ?= latest
export STOREFRONT ?= $(ALL)
export CATALOG    ?= $(ALL)
export ORDERS     ?= $(ALL)
export INVENTORY  ?= $(ALL)

COMPOSE := docker compose -f environment/compose.yaml

# "latest" moves, so it's pulled on every run. A local build exists only here.
published = $(if $(filter-out local,$($(1))),$(2))
PULL := $(strip $(call published,STOREFRONT,storefront) $(call published,CATALOG,catalog) \
                $(call published,ORDERS,orders) $(call published,INVENTORY,inventory))

.PHONY: install up replay seed versions test logs down build $(SERVICES:%=build-%)

# Each folder has its own packages, so there's no single install at the root.
install:
	@for dir in $(SERVICES:%=services/%) tests; do (cd $$dir && bun install --frozen-lockfile) || exit 1; done

# Starts from empty volumes every time, so no run inherits data from another.
up: down
	$(if $(PULL),$(COMPOSE) pull -q $(PULL))
	$(COMPOSE) up -d --wait
	@$(MAKE) --no-print-directory seed versions

# A run's id is on the dashboard. Every published build has a sha-<commit> tag,
# so a run from weeks ago starts with the same code as it had then.
replay:
	@test -n "$(RUN)" || { echo "Which run? make replay RUN=<id from the dashboard>"; exit 1; }
	$(MAKE) up $$(environment/replay-tags.sh $(RUN))

# The services create their own tables, so this runs once they are ready.
seed:
	@cat environment/seed/*.sql | $(COMPOSE) exec -T postgres psql -q -v ON_ERROR_STOP=1 -U shop shop

# What is actually running, asked of the services themselves.
versions:
	@for port in 3000 3001 3002 3003; do curl -fsS http://127.0.0.1:$$port/health; echo; done

test:
	cd tests && bun run test

logs:
	$(COMPOSE) logs --no-color storefront catalog orders inventory

down:
	@$(COMPOSE) down -v --remove-orphans

build: $(SERVICES:%=build-%)

$(SERVICES:%=build-%): build-%:
	docker build -t $(REGISTRY)/$*:local services/$*

# --- Kubernetes ---

ENV          ?= local
NAMESPACE    ?= e2e
CLUSTER      ?= e2e
KUBE_CONTEXT ?= kind-$(CLUSTER)

KUBECTL := kubectl --context $(KUBE_CONTEXT) -n $(NAMESPACE)
LOCAL   := $(filter-out $(PULL),$(SERVICES))

.PHONY: cluster cluster-down k8s-up k8s-replay k8s-seed k8s-versions k8s-test k8s-record k8s-open k8s-logs k8s-down

cluster:
	kind create cluster --name $(CLUSTER) --wait 2m

cluster-down:
	kind delete cluster --name $(CLUSTER)

# Starts from a new namespace every time, for the same reason as "up".
k8s-up: k8s-down
	$(if $(LOCAL),kind load docker-image --name $(CLUSTER) $(LOCAL:%=$(REGISTRY)/%:local))
	helm install shop environment/chart --kube-context $(KUBE_CONTEXT) -n $(NAMESPACE) --create-namespace \
		-f environment/chart/values-$(ENV).yaml \
		--set registry=$(REGISTRY) \
		--set storefront.image.tag=$(STOREFRONT) \
		--set catalog.image.tag=$(CATALOG) \
		--set orders.image.tag=$(ORDERS) \
		--set inventory.image.tag=$(INVENTORY) \
		--wait --timeout 5m
	@$(MAKE) --no-print-directory k8s-seed k8s-versions

k8s-replay:
	@test -n "$(RUN)" || { echo "Which run? make k8s-replay RUN=<id from the dashboard>"; exit 1; }
	$(MAKE) k8s-up $$(environment/replay-tags.sh $(RUN))

k8s-seed:
	@cat environment/seed/*.sql | $(KUBECTL) exec -i deploy/postgres -- psql -q -v ON_ERROR_STOP=1 -U shop shop

k8s-versions:
	@for service in storefront:3000 catalog:3001 orders:3002 inventory:3003; do \
		$(KUBECTL) exec deploy/$${service%:*} -c $${service%:*} -- wget -qO- http://127.0.0.1:$${service#*:}/health; echo; \
	done

RESULTS := test-results/$(NAMESPACE)

k8s-test:
	cd tests && REPORT_FILE=$(RESULTS)/report.json ../environment/with-port-forwards.sh $(KUBE_CONTEXT) $(NAMESPACE) \
		bun run test --output $(RESULTS)

# What ran and how it went, in tests/test-results/<namespace>/run.json. Run it after
# k8s-test, also when that failed, and before the namespace is gone.
k8s-record:
	cd tests && bun record-run.ts $(RESULTS)/report.json $(KUBE_CONTEXT) $(NAMESPACE) $(RESULTS)/run.json

k8s-open:
	$(KUBECTL) port-forward service/storefront 3000

k8s-logs:
	$(KUBECTL) get pods
	$(KUBECTL) logs -l part-of=shop --all-containers --prefix --tail=-1

k8s-down:
	@kubectl --context $(KUBE_CONTEXT) delete namespace $(NAMESPACE) --ignore-not-found
