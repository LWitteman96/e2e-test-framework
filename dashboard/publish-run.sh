#!/usr/bin/env bash
# Adds a run's record to the results branch, which GitHub Pages serves as the
# dashboard. Run it in a checkout of main. Several runs can finish at once, so it
# starts from the branch as it is now and tries again when another run pushed first.
# It keeps the newest run of each pull request and the newest three baseline runs,
# and deletes older records.
#
#   dashboard/publish-run.sh <run.json>
set -euo pipefail
record=$(realpath "$1")
id=$(jq -r .id "$record")
day=$(jq -r '.startedAt[0:10]' "$record")

page=$(mktemp)
cp dashboard/index.html "$page"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

# Keeps the newest record of each pull request and the newest three without one.
prune_runs() {
  local keep file
  keep=$(for file in runs/*/*.json; do jq -c --arg file "$file" '{file: $file, pr: .trigger.pr, at: .startedAt}' "$file"; done |
    jq -rs 'group_by(.pr) | map(sort_by(.at) | reverse | if .[0].pr == null then .[:3] else .[:1] end) | flatten | .[].file')
  for file in runs/*/*.json; do
    grep -qxF "$file" <<< "$keep" || rm "$file"
  done
  find runs -type d -empty -delete
}

for attempt in 1 2 3 4 5; do
  if git fetch --quiet origin results 2>/dev/null; then
    git checkout --quiet --force -B results origin/results
  else
    git checkout --quiet --orphan results
    git rm -rqf . && git clean -fdq
  fi

  mkdir -p "runs/$day"
  cp "$record" "runs/$day/$id.json"
  prune_runs
  # All records in one file for the page, newest first. The spans stay in each
  # run's own file, which the page loads when someone opens a run's traces.
  jq -s 'sort_by(.startedAt) | reverse | map(.tests |= map(del(.spans)))' runs/*/*.json > runs.json
  cp "$page" index.html
  touch .nojekyll

  git add -A
  git commit --quiet -m "Record run $id"
  git push --quiet origin results && exit 0

  echo "Another run pushed first, trying again ($attempt)"
  sleep $((RANDOM % 5 + 1))
done
exit 1
