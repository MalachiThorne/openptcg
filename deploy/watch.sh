#!/usr/bin/env bash
# Checks the live address. Opens one issue when something is wrong, keeps it up to date, and closes it when all is well again.
# Needs: API_URL, OWNER, and GH_TOKEN with the right to write issues. Optional: PAUSE, the seconds between tries (20).
set -euo pipefail
: "${API_URL:?}" "${OWNER:?}"
label=live-problem
open="$(gh issue list --label $label --state open --json number --jq '.[0].number // empty')"

if found="$(node scripts/watch.ts "$API_URL" "${PAUSE:-20}")"; then
  echo "$found"
  [ -z "$open" ] || gh issue close "$open" --comment "All is well again since $(date -u '+%F %H:%M') UTC."
  exit 0
fi
# Empty when the check itself broke, which must not pass as good news.
found="${found:-The check itself failed. See the log of this run.}"
echo "::error::$found"
body="$found

Address: $API_URL
Last looked: $(date -u '+%F %H:%M') UTC

This closes by itself once all is well. @$OWNER"
if [ -n "$open" ]; then gh issue edit "$open" --body "$body"
else
  gh label create $label --color b60205 --description 'The live API has a problem' --force
  gh issue create --title 'The live API has a problem' --label $label --body "$body"
fi
