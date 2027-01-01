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

## Know when it is down

GitHub looks at the live address from the outside (`.github/workflows/watch.yml`). It is asked to do so every 5 minutes, but it often waits for hours: on the first night it looked twice in 12 hours. When it does not answer, has lost cards, or has prices older than 3 days for over a minute, an issue labelled `live-problem` is opened and mentions you, so GitHub notifies you. It closes by itself once all is well.

So do not count on hearing of a problem quickly. GitHub also pauses these checks after 60 days without a change to the repository. For a public server, let a monitoring service ask `/health` every few minutes as well.

For charts of speed, use and memory, and emails about them, see [`monitoring/`](monitoring/README.md).

## Go back to an older version

**Actions → Release → Run workflow**, with the first 12 characters of the commit you want. The end-to-end tests are left out then, because they also check what an older version did not have yet.
