#!/usr/bin/env bash
# Puts one commit live. .github/workflows/deploy.yml runs this on the server
# once that commit has passed its checks and its screens are waiting in
# frontend-next/<commit>.
#
# The screens go last: people keep the old version until the new API answers,
# and if anything fails on the way, the old one is put back.
#
# Usage: release.sh <commit>
set -euo pipefail

commit=$1
cd "${APP_ROOT:-/var/www/nadakarate}"
screens=frontend-next/$commit
before=$(git rev-parse HEAD)
restarted=

# The running API isn't touched by this until it's restarted. --no-save: npm
# would otherwise rewrite package-lock.json, and git not go back over that.
use() {
  git checkout --quiet -B main "$1" &&
    (cd api && npm install --omit=dev --no-save --no-audit --no-fund)
}

# Waits until the API answers, and if a commit is given, until it's that one:
# an old process that wouldn't stop answers too.
restart_api() {
  restarted=yes
  pm2 restart nadakarate-api
  for ((i = 0; i < ${HEALTH_TRIES:-30}; i++)); do
    if curl -fs --max-time 5 "${HEALTH_URL:-http://127.0.0.1:3001/api/health}" |
      grep -F "${1:-}"; then
      return 0 # spelled out: in finish(), it would be the release's own failure
    fi
    sleep 1
  done
  echo "No answer from the API${1:+ of $1}, or it can't reach the database"
  return 1
}

finish() {
  local code=$?
  trap - EXIT
  rm -rf frontend-next
  if [[ $code -ne 0 ]]; then
    echo "This release FAILED, going back to $before"
    use "$before" || echo "The old code or packages could not be put back"
    if [[ -n $restarted ]]; then
      restart_api || echo "The old API doesn't answer either: look at the server"
    fi
  fi
  exit "$code"
}
trap finish EXIT

[[ -f $screens/index.html ]] || { echo "No screens in $screens"; exit 1; }

use "$commit"
# Goes on after a failure: two of the statements need a database extension
# that the server doesn't have.
(cd api && npm run migrate) || true
restart_api "$commit"

# index.html names the files in assets/, so those have to be there first.
# Old ones stay, for whoever still has the page from before open.
cp -r "$screens/assets" frontend/
cp -r "$screens/." frontend/
echo "$commit is live"
