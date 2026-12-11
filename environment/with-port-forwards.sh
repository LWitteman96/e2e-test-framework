#!/usr/bin/env bash
# Runs a command that can reach the services in a namespace, through STOREFRONT_URL,
# ORDERS_URL and INVENTORY_URL. The local ports are random, so runs against several
# namespaces don't clash.
#
#   with-port-forwards.sh <context> <namespace> <command...>
set -euo pipefail
context=$1 namespace=$2
shift 2

logs=$(mktemp -d)
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true; rm -rf "$logs"' EXIT

forward() { # <service> <port>
  kubectl --context "$context" -n "$namespace" port-forward "service/$1" ":$2" > "$logs/$1" 2>&1 &
  pids+=($!)
  disown # or bash reports every one it kills at the end
}

url() { # <service>
  local port
  for _ in $(seq 50); do
    port=$(sed -nE 's/^Forwarding from 127\.0\.0\.1:([0-9]+).*/\1/p' "$logs/$1")
    [ -n "$port" ] && echo "http://127.0.0.1:$port" && return
    sleep 0.2
  done
  echo "Can't reach $1:" >&2
  cat "$logs/$1" >&2
  return 1
}

forward storefront 3000
forward orders 3002
forward inventory 3003
STOREFRONT_URL=$(url storefront)
ORDERS_URL=$(url orders)
INVENTORY_URL=$(url inventory)
export STOREFRONT_URL ORDERS_URL INVENTORY_URL

"$@"
