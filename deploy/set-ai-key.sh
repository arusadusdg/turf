#!/usr/bin/env bash
# Store the AI provider and key in /etc/turf.env (never in the repo, never sent to browsers).
# Usage: bash /opt/turf/deploy/set-ai-key.sh [claude|gemini] [--no-restart]
set -euo pipefail
ENV_FILE=/etc/turf.env
[ "$(id -u)" -eq 0 ] || { echo "Run as root."; exit 1; }
PROVIDER="${1:-}"
if [ -z "$PROVIDER" ]; then read -r -p "Provider (claude or gemini): " PROVIDER; fi
PROVIDER=$(echo "$PROVIDER" | tr '[:upper:]' '[:lower:]')
case "$PROVIDER" in
  claude) VAR=ANTHROPIC_API_KEY ;;
  gemini) VAR=GEMINI_API_KEY ;;
  *) echo "Unknown provider: $PROVIDER"; exit 1 ;;
esac
read -r -s -p "Paste the $PROVIDER API key (hidden): " KEY; echo
[ -n "$KEY" ] || { echo "No key given."; exit 1; }
touch "$ENV_FILE"
sed -i '/^AI_PROVIDER=/d;/^ANTHROPIC_API_KEY=/d;/^GEMINI_API_KEY=/d' "$ENV_FILE"
printf 'AI_PROVIDER=%s\n%s=%s\n' "$PROVIDER" "$VAR" "$KEY" >> "$ENV_FILE"
chown root:turf "$ENV_FILE" 2>/dev/null || true
chmod 640 "$ENV_FILE"
echo "Saved $PROVIDER key to $ENV_FILE."
if [ "${2:-}" != "--no-restart" ]; then
  if systemctl list-unit-files turf.service >/dev/null 2>&1 && systemctl cat turf.service >/dev/null 2>&1; then
    systemctl restart turf && sleep 2 && curl -fsS http://127.0.0.1:3000/healthz && echo
  else
    echo "Turf isn't installed yet; the key will be used once you run: bash /opt/turf/deploy/bootstrap.sh"
  fi
fi
