#!/usr/bin/env bash
# Install Cockpit (browser dashboard for the server) behind Caddy at https://server.<domain>.
# Run once as root:  bash /opt/turf/deploy/install-cockpit.sh
# Needs a DNS A record "server" pointing to this server. Cockpit's own port stays closed to the internet.
set -euo pipefail
DOMAIN="${DOMAIN:-studyturf.bond}"
HOST="server.$DOMAIN"
[ "$(id -u)" -eq 0 ] || { echo "Run this as root."; exit 1; }

echo "== Installing Cockpit"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends cockpit cockpit-ws cockpit-system cockpit-bridge

echo "== Dashboard login user"
# Cockpit blocks root logins, so it needs a normal user with sudo rights.
read -r -p "Username for the dashboard (e.g. elliot): " ADMIN_USER
[[ "$ADMIN_USER" =~ ^[a-z][a-z0-9_-]{1,30}$ ]] || { echo "Use lowercase letters and numbers only."; exit 1; }
if ! id "$ADMIN_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$ADMIN_USER"
fi
usermod -aG sudo "$ADMIN_USER"
echo "Choose a strong password for $ADMIN_USER (you'll use it to log in to the dashboard):"
passwd "$ADMIN_USER"

echo "== Cockpit listens on localhost only; Caddy serves it over HTTPS"
mkdir -p /etc/systemd/system/cockpit.socket.d
cat > /etc/systemd/system/cockpit.socket.d/listen.conf <<'EOF'
[Socket]
ListenStream=
ListenStream=127.0.0.1:9090
EOF
cat > /etc/cockpit/cockpit.conf <<EOF
[WebService]
Origins = https://$HOST wss://$HOST
ProtocolHeader = X-Forwarded-Proto
AllowUnencrypted = true
LoginTitle = $HOST

[Session]
IdleTimeout = 30
EOF
systemctl daemon-reload
systemctl enable --now cockpit.socket
systemctl restart cockpit.socket

if ! grep -q "^$HOST" /etc/caddy/Caddyfile; then
  cat >> /etc/caddy/Caddyfile <<EOF

$HOST {
	reverse_proxy 127.0.0.1:9090
}
EOF
fi
caddy validate --config /etc/caddy/Caddyfile
chown -R caddy:caddy /var/log/caddy
systemctl reload caddy

echo
echo "Done. Open https://$HOST and log in as $ADMIN_USER."
echo "If the page doesn't load yet, check that the DNS A record 'server' points to $(hostname -I | awk '{print $1}')."
echo "Useful pages in Cockpit: Overview (health), Services (turf, caddy, turf-backup.timer), Logs, Terminal."
