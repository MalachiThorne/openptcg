# How a change goes live

1. **Test.** Every pull request runs the full test suite, builds the Docker image and checks it from the outside.
2. **Publish.** On `main`, the image goes to `ghcr.io/malachithorne/openptcg`, for Intel and ARM. It is started twice and checked before it becomes `latest`.
3. **Release.** The `live` tag moves to the new version and the host pulls it. The live address is then checked until it runs that version, and with `SKIP_LIMIT_KEY` set, all end-to-end tests run against it. If it does not work within 10 minutes, the version before is put back and the run fails. If the live address did not answer before the release either, the run cannot tell which version should be back, and asks you to check.

Steps 1 and 2 always run. Step 3 is off until a host is set up.

## Set up a host

Any host that runs a Docker image and pulls new versions will do. It either has a deploy hook (an address that makes it pull and restart) or looks for new versions itself. [`oracle/`](oracle/README.md) sets up a free server that does the second, and does steps 1 and 2 for you.

1. Run `ghcr.io/malachithorne/openptcg:live`, port 3000, with a volume at `/app/data` for the cards and one at `/app/prices`. The user inside the container is `node` (1000), who must be able to write to both.
2. Set `PUBLIC_URL`, `RATE_LIMIT` and, behind a proxy, `CLIENT_IP_HEADER`. The main README explains them.
3. If the host has a deploy hook, open **Settings → Environments → production** on GitHub and add the secret `DEPLOY_HOOK_URL`. Keep it there and not with the repository's secrets, because only `main` can use this environment.
4. Under **Settings → Secrets and variables → Actions → Variables**, add `API_URL`, such as `https://api.example.com`. This turns releases and the check below on.
5. To test every release completely, make up a secret of at least 32 letters and numbers, such as with `openssl rand -hex 32`. Give it to the server as `SKIP_LIMIT_KEY`, and to GitHub as a secret with the same name, next to `DEPLOY_HOOK_URL`. The tests make about a thousand requests, more than a visitor may.

To approve each release yourself, open **Settings → Environments → production** and add yourself as a required reviewer.

## Put Cloudflare in front

Most of the work of a small server is encryption: every visitor who connects directly costs it more than the answer itself. [Cloudflare](https://www.cloudflare.com/plans/free/)'s free plan can take that over. Visitors then connect to Cloudflare, which keeps copies of answers for 5 minutes and asks our server only for what it does not have, over a few connections that stay open.

**This is prepared, but off.** Nothing below happens by itself. Do the steps in this order, because after step 6 without step 1 and 2, many visitors share one request limit and get a 429.

Know this first: Cloudflare then sees the address of every visitor and what they ask for. Say so wherever you tell visitors what happens to their data.

These steps are for a server made with [`oracle/`](oracle/README.md), and a domain that [is already at Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/). Replace `api.example.com` with your address. Cloudflare sometimes moves its buttons. The links lead to its own descriptions, last read on 2027-01-01.

1. **Give the server a key.** It proves that a request came through *your* Cloudflare account. An address of Cloudflare alone does not prove that, because [all its customers share them](https://developers.cloudflare.com/fundamentals/reference/http-headers/#trust-visitor-ip-headers), and some can write any visitor's address they like. On the server:
   ```bash
   openssl rand -hex 32 | sudo install -m 600 /dev/stdin /opt/openptcg/cloudflare.key
   sudo systemctl start openptcg-cloudflare && sudo journalctl -u openptcg-cloudflare -n 3
   sudo cat /opt/openptcg/cloudflare.key
   ```
   The second line must say that Cloudflare's addresses are up to date. The third shows the key for the next step. Show it to nobody else. If the server has no `openptcg-cloudflare`, it is older than this: see [Bring an older server up to date](oracle/README.md#bring-an-older-server-up-to-date).
2. **Let Cloudflare send the key.** [Rules → Overview → Create rule → Request Header Transform Rule](https://developers.cloudflare.com/rules/transform/request-header-modification/create-dashboard/). Choose **Custom filter expression**, Hostname equals `api.example.com`. Under **Modify request header** choose **Set static**, header name `X-Cloudflare-Key`, and the key as value. Deploy.
3. **Encrypt the way to our server, and check its certificate.** [SSL/TLS → Overview → Configure](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/), encryption mode **Full (strict)**. This holds for the whole domain, so every other site on it that goes through Cloudflare needs a valid certificate too. Leave [Always Use HTTPS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/) off: our server sends people to https itself, and renews its certificate over http.
4. **Say what may be kept.** [Caching → Cache Rules → Create rule](https://developers.cloudflare.com/cache/how-to/cache-rules/create-dashboard/). Without this rule Cloudflare [keeps none of our answers](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/). Choose **Custom filter expression**, then **Edit expression**, and paste:
   ```txt
   (http.host eq "api.example.com" and (starts_with(http.request.uri.path, "/v1/") or starts_with(http.request.uri.path, "/v2/") or starts_with(http.request.uri.path, "/ja/")) and not any(lower(http.request.headers.names[*])[*] == "x-skip-limit-key"))
   ```
   The last part makes our own tests reach the server and not a copy. Then set:
   - **Cache eligibility:** Eligible for cache.
   - **[Edge TTL](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/#edge-ttl):** *Use cache-control header if present, bypass cache if not.* Our server allows 5 minutes for good answers and forbids it for errors.
   - **[Browser TTL](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/#browser-ttl):** *Respect origin.* Do not skip this one. Otherwise Cloudflare [tells browsers to keep answers for 4 hours](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/#browser-cache-ttl), and prices get old.
5. **Switch off what blocks programs.** An API is used by programs, which these take for bad robots:
   - [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/): off. It holds for the whole domain.
   - [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/): off for this hostname, with a configuration rule.
   - [Always Online](https://developers.cloudflare.com/cache/troubleshooting/always-online/): off. Cloudflare advises against it for APIs, and it would show old prices.
   - [Smart Tiered Cache](https://developers.cloudflare.com/cache/how-to/tiered-cache/): on. This one helps: Cloudflare's places then ask each other first, and our server less.
6. **Switch it on.** [DNS → Records](https://developers.cloudflare.com/dns/proxy-status/), the record of `api.example.com`: **Proxied** (orange cloud).
7. **Check it** after 5 minutes, from your own computer:
   ```bash
   curl -sI https://api.example.com/v2/types | grep -iE 'cf-cache-status|cache-control|ratelimit'        # twice: the second time HIT, max-age=300, and no ratelimit
   curl -sI https://api.example.com/health | grep -iE 'cf-cache-status|cache-control'                    # never HIT
   curl -sI https://api.example.com/v2/cards/none | grep -iE 'cf-cache-status|ratelimit-remaining'       # never HIT, and one less each time
   ```
   Do the last one on a phone without Wi-Fi as well. It must have a number of its own. If it continues yours, the server does not believe the key: compare it with step 2.

**To switch it off,** set the record to **DNS only**, and wait 5 minutes. Then `sudo rm /opt/openptcg/cloudflare.key && sudo systemctl start openptcg-cloudflare`. After that nobody can send the server another address than their own, as before.

What to know once it is on:

- **Prices** in a copy are at most 5 minutes old, as in a browser today. Both together can make 10. To get rid of wrong answers at once, use [Purge Everything](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-everything/).
- **The request limit** counts only what Cloudflare has to ask our server for. Good answers then have no `RateLimit-*` headers, because a copy goes to many people.
- **Our own numbers** about use leave out everything that Cloudflare answers itself.
- **Cloudflare's addresses** change rarely. The server looks for new ones every day, and keeps the old ones when a list looks wrong. `systemctl status openptcg-cloudflare` shows the last time.
- **The certificate** of our own server is still needed and still renews itself, through Cloudflare. That has not been tried yet, so look at it about 60 days later: `openssl s_client -connect <server's address>:443 -servername api.example.com </dev/null 2>/dev/null | openssl x509 -noout -enddate`

## Know when it is down

GitHub looks at the live address from the outside (`.github/workflows/watch.yml`). It is asked to do so every 5 minutes, but it often waits for hours: on the first night it looked twice in 12 hours. When it does not answer, has lost cards, or has prices older than 3 days for over a minute, an issue labelled `live-problem` is opened and mentions you, so GitHub notifies you. It closes by itself once all is well.

So do not count on hearing of a problem quickly. GitHub also pauses these checks after 60 days without a change to the repository. For a public server, let a monitoring service ask `/health` every few minutes as well.

For charts of speed, use and memory, and emails about them, see [`monitoring/`](monitoring/README.md).

## Go back to an older version

**Actions → Release → Run workflow**, with the first 12 characters of the commit you want. The end-to-end tests are left out then, because they also check what an older version did not have yet.
