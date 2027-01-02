#!/usr/bin/env bash
# Start time, memory at rest and after use. Three times each. Two cores, port 3397.
b=~/openptcg-goplan; cd $b/app; node=~/openptcg-load/node/bin/node
once() { # name, settings...
  name=$1; shift
  t0=$(date +%s%N)
  env PORT=3397 PRICES=off PRICES_DIR=$b/prices METRICS_PORT=3398 "$@" taskset -c 0,1 $node src/server.ts > $b/log 2>&1 & 
  until curl -sf localhost:3397/health > /dev/null; do sleep 0.02; done
  t1=$(date +%s%N); pid=$(pgrep -f 'src/server.ts' -n); sleep 8
  m() { awk -v k=$1 '$1==k":" {print int($2/1024)}' /proc/$pid/status; }
  rest=$(m VmRSS); peak=$(m VmHWM); cpu=$(awk '{print ($14+$15)/100}' /proc/$pid/stat)
  kill $pid; t2=$(date +%s%N); wait 2>/dev/null; t3=$(date +%s%N)
  echo "$name: first answer after $(( (t1-t0)/1000000 )) ms ($cpu s of work), at rest $rest MB, most while starting $peak MB, stop $(( (t3-t2)/1000000 )) ms, load $(cut -d' ' -f1 /proc/loadavg)"
}
for i in 1 2 3; do once all HISTORY=on; once "without Japanese" JAPANESE=off; done
