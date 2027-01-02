# Run it free on Oracle Cloud

Oracle gives every account [two processors and 12 GB of memory for free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), with no end date. This folder creates one small server there, with openptcg, an https certificate and automatic updates.

## What you do once

1. **[Create an account](https://signup.oraclecloud.com/).** It asks for a phone number and a credit card. Oracle says the card [is not charged unless you upgrade](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm). Choose the home region with care: free servers only exist there.
2. **Install [Oracle's command-line tool](https://docs.oracle.com/en-us/iaas/Content/API/SDKDocs/cliinstall.htm)** and sign in through your browser. The sign-in lasts an hour.
   ```bash
   oci session authenticate --profile-name DEFAULT
   export OCI_CLI_AUTH=security_token
   ```
3. **Make an SSH key** if you have none: `ssh-keygen -t ed25519 -f ~/.ssh/openptcg`

## Create the server

```bash
bash deploy/oracle/create.sh api.example.com ~/.ssh/openptcg.pub
```

- It prints an address. Add the DNS record it asks for. The certificate follows by itself.
- **"No free server left right now"** is common. Run it again later. It continues where it stopped, and never makes a second server.
- To test every release completely, put `SKIP_LIMIT_KEY=<your secret>` in front of the command. [Set up a host](../README.md#set-up-a-host) explains it.
- To use your own copy of the image, change its address in `server.yaml` first.

The server runs the image tagged `live` and looks for a new one every minute, so it needs no deploy hook. It starts with the first release: do step 4 of [Set up a host](../README.md#set-up-a-host), then run **Actions → Release**.

## Change a setting

The server reads `server.yaml` once, on its very first start. **Merging a change to that file does not change a server that already runs.** Change both, so that the next server gets it too:

1. Sign in: `ssh -i ~/.ssh/openptcg ubuntu@<address>`
2. Edit the setting: `sudo nano /opt/openptcg/compose.yaml`, or `Caddyfile` beside it for the web server.
3. Use it: `sudo systemctl start openptcg`. After a change to `Caddyfile`, run `sudo docker restart openptcg-web-1` instead.
4. Check it. For the request limit, `curl -sI https://<your domain>/v2/types | grep -i ratelimit-limit` shows the new number.

To see what changed since the server was made, run `git log --oneline -- deploy/oracle/server.yaml` and compare the dates.

### Bring an older server up to date

This writes everything from the newest `server.yaml`, except `compose.yaml`, which holds your own settings. If you changed the `Caddyfile`, keep a copy and make your change again.

```bash
curl -fsS https://raw.githubusercontent.com/MalachiThorne/openptcg/main/deploy/oracle/server.yaml -o server.yaml
sudo python3 -c '
import yaml
for file in yaml.safe_load(open("server.yaml"))["write_files"]:
    if not file["path"].endswith("compose.yaml"): open(file["path"], "w").write(file["content"].replace("DOMAIN_HERE", "<your domain>"))'
grep -q ./cloudflare: /opt/openptcg/compose.yaml || sudo sed -i 's#\./Caddyfile:/etc/caddy/Caddyfile:ro,#& ./cloudflare:/etc/caddy/cloudflare:ro,#' /opt/openptcg/compose.yaml
sudo systemctl daemon-reload
sudo systemctl enable --now openptcg-cloudflare.timer
sudo systemctl start openptcg
```

The https address is away for a few seconds while the web server starts again.

## What updates itself, and what does not

| By itself | By you |
|---|---|
| The API, within a minute of a release | Settings, as above |
| Caddy, the web server, once a day | The monitor: raise its number in `compose.yaml` when [a new version](https://github.com/grafana/alloy/releases) fixes a security problem |
| Ubuntu's security fixes | A restart when Ubuntu asks for one: `ls /var/run/reboot-required`, then `sudo reboot` |
| The https certificate, and Cloudflare's addresses if you [put it in front](../README.md#put-cloudflare-in-front) | The keys for Grafana, before they run out |
| Cards and prices | The marks allowed in Standard, in `rules/standard.json`, about once a year, usually in April |

## Will Oracle take the server back?

Oracle may take back a free server that is idle. It [counts as idle](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) when, over 7 days, processor, network **and** memory all stay under 20%. That is why the script asks for 2 GB and not the free 12: the API alone uses about 350 MB, and 20% of 2 GB is about 410 MB. In a test, everything together used about 445 MB before counting Ubuntu's own core. With 12 GB it would look idle. After a day, check **Memory utilization** on the server's page at Oracle. If it is close to 20%, create the server with `MEMORY=1` instead.

Oracle promises neither uptime nor that free servers stay available. Nothing is kept only on this server, so a new one can replace it: run the script again and change the DNS record.

## Look inside

```bash
ssh -i ~/.ssh/openptcg ubuntu@<address>
sudo journalctl -u openptcg -n 20     # updates
sudo docker logs openptcg-api-1       # the API
```
