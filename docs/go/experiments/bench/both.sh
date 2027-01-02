#!/usr/bin/env bash
# Both versions in turn, for the decision after phase 3. Single requests and memory, one core. See "TypeScript and Go side by side" in docs/go/benchmarks.md.
# Usage, in Linux: bash both.sh <folder made by the two commands there> [rounds, usually 5] [seconds for each kind, usually 2]
set -eu
here=$(cd "$(dirname "$0")" && pwd); from=$(cd "$1" && pwd); rounds=${2:-5}; seconds=${3:-2}
node=${NODE:-$HOME/openptcg-load/node/bin/node}; b=$(mktemp -d ~/openptcg-both.XXXXXX)
mkdir "$b/app" "$b/prices"
tar xf "$from/app.tar" -C "$b/app"; mkdir -p "$b/app/data"; cp "$from/base.json" "$b/app/data/"; cp "$from/openptcg" "$b/openptcg"; chmod +x "$b/openptcg"
echo "# $(uptime) | $(nproc) threads | $(lscpu | grep 'Model name' | sed 's/.*: *//') | node $("$node" -v)"
for round in $(seq "$rounds"); do
  for server in node "$b/openptcg"; do
    echo "# round $round $(basename "$server")"
    BENCH_HOME=$b "$node" "$here/kinds.mjs" "$seconds" "$server"
  done
done
echo "# $(uptime) | the copy is in $b and can be deleted"
