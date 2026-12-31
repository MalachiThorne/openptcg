#!/usr/bin/env bash
# Puts a published version live, checks it from the outside, and goes back to the one before if it does not work.
# The host always runs the image tagged "live". This moves that tag, then calls the host's deploy hook to make it pull.
# Needs: IMAGE, VERSION, API_URL. Optional: DEPLOY_HOOK_URL, for a host that does not look for new versions itself, WAIT, the seconds a release may take (600), and SKIP_LIMIT_KEY, which also runs all end-to-end tests on the live address.
set -euo pipefail
: "${IMAGE:?}" "${VERSION:?}" "${API_URL:?}"
wait="${WAIT:-600}"

go_live() {
  docker buildx imagetools create --tag "$IMAGE:live" "$1"
  if [ -z "${DEPLOY_HOOK_URL:-}" ]; then echo 'No deploy hook is set, so the host has to pull the new version itself.'; return 0; fi
  # The hook's address is a secret, so nothing about the request is printed.
  curl -fsS -o /dev/null -X POST --retry 3 --max-time 60 "$DEPLOY_HOOK_URL" 2>/dev/null || { echo 'The deploy hook did not accept the request.'; return 1; }
}

# A lost connection must not take back a good release, so the tests get a second try.
fully_tested() {
  if [ -z "${SKIP_LIMIT_KEY:-}" ]; then echo 'No SKIP_LIMIT_KEY is set, so the end-to-end tests are left out.'; return 0; fi
  timeout 300 node scripts/e2e.ts "$API_URL" || { echo 'The end-to-end tests failed. Trying once more.'; timeout 300 node scripts/e2e.ts "$API_URL"; }
}

before="$(docker buildx imagetools inspect "$IMAGE:live" 2>/dev/null | sed -n 's/^Digest: *\(sha256:[0-9a-f]*\).*/\1/p' || true)"
version_before="$(curl -fsS --max-time 15 "$API_URL/health" 2>/dev/null | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version ?? ""' 2>/dev/null || true)"
echo "Live now: ${version_before:-nothing}. Releasing $VERSION."

if go_live "$IMAGE:$VERSION" && node scripts/smoke.ts "$API_URL" "$VERSION" "$wait" && fully_tested; then
  echo "$VERSION is live."
  exit 0
fi
if [ -z "$before" ]; then echo 'There is no earlier version to go back to.'; exit 1; fi
echo "$VERSION does not work. Going back to ${version_before:-the version before}."
go_live "$IMAGE@$before"
# Without its version there is nothing to look for: the check below would also accept the new version, which may still be running.
if [ -z "$version_before" ]; then
  echo "The version before was put back, but could not be confirmed, because $API_URL did not say what it ran before this release. Check it yourself. $VERSION was not released."
  exit 1
fi
node scripts/smoke.ts "$API_URL" "$version_before" "$wait"
echo "$version_before is live again. $VERSION was not released."
exit 1
