#!/usr/bin/env bash
# Prints the tag overrides that start exactly the builds a recorded run used,
# such as "STOREFRONT=sha-5223cf9 CATALOG=sha-5223cf9 ...". It reads the run's
# record from the results branch, and checks that every build can still be pulled.
#
#   REGISTRY=ghcr.io/<owner>/<repo> replay-tags.sh <run id>
set -euo pipefail
run=$1

git fetch --quiet origin results
file=$(git ls-tree -r --name-only origin/results -- runs | grep -F "/$run.json" || true)
if [ -z "$file" ]; then
  echo "No run $run on the results branch. The ids are on the dashboard." >&2
  exit 1
fi

overrides=()
while IFS=$'\t' read -r name tag revision; do
  if [ -z "$revision" ]; then
    echo "$name ran $tag, a build made by hand, so it can't be started again." >&2
    exit 1
  fi
  image="$REGISTRY/$name:sha-${revision:0:7}"
  # Builds from before CI tagged them with their commit only had moving tags.
  if ! docker manifest inspect "$image" > /dev/null 2>&1; then
    echo "$image doesn't exist. That run is older than the commit tags, or the image was deleted." >&2
    exit 1
  fi
  overrides+=("$(echo "$name" | tr '[:lower:]' '[:upper:]')=sha-${revision:0:7}")
done < <(git show "origin/results:$file" | jq -r '.services[] | [.name, .tag, (.revision // "")] | @tsv')

echo "${overrides[*]}"
