# See how the API is doing

One page with speed (p50, p95, p99), use, errors, price downloads, memory, processor, disk and network, and an email when the API is down. It works with [Grafana Cloud's free plan](https://grafana.com/pricing/), which needs no credit card and keeps 14 days. The API itself keeps one small file per day for good, in the folder `usage` next to its prices.

| File | What it does |
|---|---|
| `config.alloy` | Runs on the server. Reads the numbers every minute and sends them to Grafana |
| `apply.ts` | Runs on your computer. Puts the dashboard and the alerts into Grafana. Run it again after a change |

## Turn it on

The server from [`oracle/`](../oracle/README.md) is prepared for this.

1. Create an account at [grafana.com](https://grafana.com/). Under **Connections → Hosted Prometheus metrics**, copy the address and the user number, and make a key that may only write metrics. It starts with `glc_`.
2. Put them into a file called `monitoring.env`:
   ```
   GRAFANA_METRICS_URL=https://prometheus-…/api/prom/push
   GRAFANA_METRICS_USER=123456
   GRAFANA_METRICS_KEY=glc_…
   ```
3. Copy both files to the server. The sender starts within a minute.
   ```bash
   scp -i ~/.ssh/openptcg monitoring.env deploy/monitoring/config.alloy ubuntu@<address>:
   ssh -i ~/.ssh/openptcg ubuntu@<address> 'sudo install -m 600 monitoring.env config.alloy /opt/openptcg/ && rm monitoring.env config.alloy'
   ```
4. In Grafana, under **Administration → Service accounts**, make one with the role Admin and a token. Then:
   ```bash
   GRAFANA_URL=https://<name>.grafana.net GRAFANA_TOKEN=… ALERT_EMAIL=you@example.com node deploy/monitoring/apply.ts
   ```

## When you get an email

| Alert | When |
|---|---|
| The API is down | No numbers from it for 5 minutes |
| The server looks idle to Oracle | Memory near 20%, where a quiet free server may be taken back |

Each comes once, and again after a week if nothing changed. Errors, slow answers, old prices and a full disk are on the dashboard and send no email. `ALERTS_PAUSED=1` keeps both quiet, for example before there is a server.

These look from the inside. Whether visitors can reach the API is checked by [`watch.yml`](../../.github/workflows/watch.yml).

The sender takes about 170 MB of memory. It can see the server's processes and network, but not its files.
