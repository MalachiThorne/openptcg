#!/usr/bin/env bash
# Both versions in turn: single requests and memory, one core. See "TypeScript and Go side by side" in docs/go/benchmarks.md, and both.mjs for what makes it fair.
# Usage, in Linux: bash both.sh <folder made by the two commands there> [rounds, usually 5] [share of the questions, usually 1]
set -eu
here=$(cd "$(dirname "$0")" && pwd); from=$(cd "$1" && pwd); rounds=${2:-5}; share=${3:-1}
node=${NODE:-$HOME/openptcg-load/node/bin/node}; b=$(mktemp -d ~/openptcg-both.XXXXXX); export BENCH_HOME=$b
mkdir "$b/app" "$b/prices"
tar xf "$from/app.tar" -C "$b/app"; mkdir -p "$b/app/data"; cp "$from/base.json" "$b/app/data/"; cp "$from/openptcg" "$b/openptcg"; chmod +x "$b/openptcg"
# The server has processor 0. Who asks stays away from it, and from the other half of the same physical core.
others=$(lscpu -p=CPU,CORE | awk -F, '/^#/ { next } $1 == 0 { mine = $2 } { core[$1] = $2 } END { for (cpu in core) if (core[cpu] != mine) printf "%s%s", n++ ? "," : "", cpu }')
[ -n "$others" ] || { echo "This needs a second physical core for the program that asks" >&2; exit 1; }
echo "# $(uptime) | $(nproc) threads | $(lscpu | grep 'Model name' | sed 's/.*: *//') | node $("$node" -v) | asked from $others"
"$node" "$here/both.mjs" questions "$b/questions.json"
for round in $(seq "$rounds"); do
  for server in node "$b/openptcg"; do
    echo "# round $round $(basename "$server")"
    taskset -c "$others" "$node" "$here/both.mjs" measure "$b/questions.json" "$server" "$share" | tee -a "$b/results.txt"
  done
done
echo "# $(uptime) | the copy is in $b and can be deleted"
"$node" "$here/both.mjs" table "$b/results.txt"
