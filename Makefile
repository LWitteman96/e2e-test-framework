# Run the shop with any mix of builds, then test it. CI runs these same commands.
#
#   make install                install every folder's packages, for your editor
#   make up                     every service on its latest published build
#   make up ORDERS=pr-12        orders on the build from PR 12, the rest on latest
#   make build-orders           build your working copy as orders:local
#   make up ORDERS=local        ... and run it against the latest of the rest
#   make up ALL=local           every service on your working copy
#   make test                   run the e2e tests against what is up
#   make down                   remove everything, data included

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

.PHONY: install up seed versions test logs down build $(SERVICES:%=build-%)

# Each folder has its own packages, so there's no single install at the root.
install:
	@for dir in $(SERVICES:%=services/%) tests; do (cd $$dir && bun install --frozen-lockfile) || exit 1; done

# Starts from empty volumes every time, so no run inherits data from another.
up: down
	$(if $(PULL),$(COMPOSE) pull -q $(PULL))
	$(COMPOSE) up -d --wait
	@$(MAKE) --no-print-directory seed versions

# The services create their own tables, so this runs once they are ready.
seed:
	@cat environment/seed/*.sql | $(COMPOSE) exec -T postgres psql -q -v ON_ERROR_STOP=1 -U shop shop

# What is actually running, asked of the services themselves.
versions:
	@for port in 3000 3001 3002 3003; do curl -fsS http://127.0.0.1:$$port/health; echo; done

test:
	cd tests && bun install --frozen-lockfile && bunx playwright test

logs:
	$(COMPOSE) logs --no-color storefront catalog orders inventory

down:
	@$(COMPOSE) down -v --remove-orphans

build: $(SERVICES:%=build-%)

$(SERVICES:%=build-%): build-%:
	docker build -t $(REGISTRY)/$*:local services/$*
