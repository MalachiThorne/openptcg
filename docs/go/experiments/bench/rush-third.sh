#!/usr/bin/env bash
# The project's own load test at the third of the pace for 45 seconds, three times. Two cores for the server.
cd ~/openptcg-goplan/app; export K6=~/openptcg-load/k6
for i in 1 2 3; do echo "run $i, load before $(cut -d' ' -f1 /proc/loadavg)"; ~/openptcg-load/node/bin/node scripts/load.ts USERS=300000 SECONDS=45; echo "exit $?"; done
