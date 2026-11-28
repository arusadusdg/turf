#!/usr/bin/env bash
# Pull the latest main from GitHub and restart Turf if it changed. Rolls back if the new version fails its health check.
# Run by turf-deploy.timer every 2 minutes (as root).
set -euo pipefail
APP_DIR=/opt/turf
KEY=/root/.ssh/turf_deploy
export GIT_SSH_COMMAND="ssh -i $KEY -o StrictHostKeyChecking=accept-new -o BatchMode=yes"
cd "$APP_DIR"

git fetch --quiet origin main
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse origin/main)
[ "$OLD" = "$NEW" ] && exit 0

echo "Deploying $NEW (was $OLD)"
LOCK_CHANGED=$(git diff --name-only "$OLD" "$NEW" -- package-lock.json | wc -l)
git reset --hard --quiet "$NEW"

rollback() {
  echo "New version failed; rolling back to $OLD"
  git reset --hard --quiet "$OLD"
  [ "$LOCK_CHANGED" -gt 0 ] && npm ci --omit=dev --no-audit --no-fund
  chmod -R a+rX "$APP_DIR"
  systemctl restart turf
  exit 1
}

if [ "$LOCK_CHANGED" -gt 0 ]; then npm ci --omit=dev --no-audit --no-fund || rollback; fi
for f in server/*.js; do node --check "$f" || rollback; done
chmod -R a+rX "$APP_DIR"
chmod 700 "$APP_DIR/.git"
systemctl restart turf

for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1; then echo "Deployed $NEW"; exit 0; fi
  sleep 1
done
rollback
