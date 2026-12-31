# How a change goes live

1. **Test.** Every pull request runs the full test suite, builds the Docker image and checks it from the outside.
2. **Publish.** On `main`, the image goes to `ghcr.io/malachithorne/openptcg`, for Intel and ARM. It is started twice and checked before it becomes `latest`.
3. **Release.** The `live` tag moves to the new version and the host pulls it. The live address is then checked until it runs that version. If it does not work within 10 minutes, the version before is put back and the run fails. If the live address did not answer before the release either, the run cannot tell which version should be back, and asks you to check.

Steps 1 and 2 always run. Step 3 is off until a host is set up.

## Set up a host

Any host that runs a Docker image and pulls new versions will do. It either has a deploy hook (an address that makes it pull and restart) or looks for new versions itself. [`oracle/`](oracle/README.md) sets up a free server that does the second, and does steps 1 and 2 for you.

1. Run `ghcr.io/malachithorne/openptcg:live`, port 3000, with a volume at `/app/data` for the cards and one at `/app/prices`. The user inside the container is `node` (1000), who must be able to write to both.
2. Set `PUBLIC_URL`, `RATE_LIMIT` and, behind a proxy, `CLIENT_IP_HEADER`. The main README explains them.
3. If the host has a deploy hook, open **Settings → Environments → production** on GitHub and add the secret `DEPLOY_HOOK_URL`. Keep it there and not with the repository's secrets, because only `main` can use this environment.
4. Under **Settings → Secrets and variables → Actions → Variables**, add `API_URL`, such as `https://api.example.com`. This turns releases on.

To approve each release yourself, open **Settings → Environments → production** and add yourself as a required reviewer.

## Go back to an older version

**Actions → Release → Run workflow**, with the first 12 characters of the commit you want.
