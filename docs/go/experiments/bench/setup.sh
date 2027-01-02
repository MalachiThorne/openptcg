#!/usr/bin/env bash
# Makes a Linux copy of today's version for measuring. Touches only ~/openptcg-goplan.
set -eu
here=$(cd "$(dirname "$0")" && pwd); b=~/openptcg-goplan; mkdir -p $b/app $b/prices
tar xf "$here/../out/app.tar" -C $b/app; cp "$here/../out/prices.json" $b/prices/; cp "$here/../out/prices.json" $b/app/data/; cp "$here/../sqlite/small.db" $b/prices/history.db
ls $b/app/data; ~/openptcg-load/node/bin/node -v; ~/openptcg-load/k6 version; cat /etc/os-release | head -1; lscpu | grep 'Model name'; lscpu -e=CPU,CORE | head -6
