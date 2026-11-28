#!/usr/bin/env bash
# Turf server bootstrap for a fresh Ubuntu 24.04 box (Hetzner, 1 vCPU / 1 GB).
# Run as root from the cloned repo:  bash /opt/turf/deploy/bootstrap.sh
# Safe to re-run: every step checks what is already there.
set -euo pipefail

DOMAIN="${DOMAIN:-studyturf.bond}"
APP_DIR=/opt/turf
DATA_DIR=/var/lib/turf
BACKUP_DIR=/var/backups/turf
ENV_FILE=/etc/turf.env
APP_USER=turf

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Run this as root."; exit 1; }
[ -f "$APP_DIR/server/index.js" ] || { echo "Clone the repo to $APP_DIR first."; exit 1; }

say "1/9 Swap (2 GB) so npm installs don't run out of memory"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-turf-swap.conf
fi
free -h

say "2/9 System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw sqlite3 poppler-utils build-essential python3 \
  debian-keyring debian-archive-keyring apt-transport-https unattended-upgrades

say "3/9 Node.js 22 LTS"
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

say "4/9 Caddy (reverse proxy with automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  if curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
     && curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list; then
    chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
  fi
  apt-get install -y caddy
fi
caddy version

say "5/9 App user, folders and dependencies"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$DATA_DIR" "$BACKUP_DIR"
chown "$APP_USER:$APP_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"
chmod 700 "$BACKUP_DIR"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund
chmod -R a+rX "$APP_DIR"
chmod 700 "$APP_DIR/.git"

say "6/9 Secrets (/etc/turf.env, readable only by root and the app)"
NEW_ENV=0
[ -f "$ENV_FILE" ] || NEW_ENV=1
touch "$ENV_FILE"
# Add any missing setting without touching existing ones (e.g. an AI key saved earlier).
add_env() { grep -q "^$1=" "$ENV_FILE" || echo "$1=$2" >> "$ENV_FILE"; }
add_env PORT 3000
add_env HOST 127.0.0.1
add_env TURF_DATA "$DATA_DIR"
if ! grep -q '^ADMIN_INVITE=' "$ENV_FILE"; then
  INVITE=$(node -e "const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',b=require('crypto').randomBytes(8);let s='';for(const x of b)s+=a[x%32];console.log(s.slice(0,4)+'-'+s.slice(4))")
  echo "ADMIN_INVITE=$INVITE" >> "$ENV_FILE"
fi
chown root:"$APP_USER" "$ENV_FILE"
chmod 640 "$ENV_FILE"
if ! grep -qE '^(ANTHROPIC|GEMINI)_API_KEY=' "$ENV_FILE"; then
  echo
  echo "Which AI provider? Type claude, gemini, or press Enter to skip (you can add it later"
  echo "with: bash $APP_DIR/deploy/set-ai-key.sh gemini)"
  read -r -p "> " PROVIDER || PROVIDER=""
  if [ -n "${PROVIDER:-}" ]; then
    bash "$APP_DIR/deploy/set-ai-key.sh" "$PROVIDER" --no-restart
  fi
else
  echo "AI key already saved: $(grep -oE '^AI_PROVIDER=.*' "$ENV_FILE" || echo 'provider set')"
fi

say "7/9 systemd services: app, nightly backup, auto-deploy"
cat > /etc/systemd/system/turf.service <<EOF
[Unit]
Description=Turf study map
After=network.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
ExecStart=/usr/bin/node --max-old-space-size=384 server/index.js
Restart=always
RestartSec=3
MemoryMax=600M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA_DIR /tmp
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/turf-backup.service <<EOF
[Unit]
Description=Turf nightly SQLite backup

[Service]
Type=oneshot
ExecStart=/bin/bash $APP_DIR/deploy/backup.sh
EOF
cat > /etc/systemd/system/turf-backup.timer <<'EOF'
[Unit]
Description=Turf nightly SQLite backup

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF

cat > /etc/systemd/system/turf-deploy.service <<EOF
[Unit]
Description=Turf auto-deploy from GitHub

[Service]
Type=oneshot
ExecStart=/bin/bash $APP_DIR/deploy/update.sh
EOF
cat > /etc/systemd/system/turf-deploy.timer <<'EOF'
[Unit]
Description=Check GitHub for a new Turf version every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now turf.service turf-backup.timer turf-deploy.timer

say "8/9 Caddy site for $DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	log {
		output file /var/log/caddy/turf.log {
			roll_size 10mb
			roll_keep 3
		}
	}
}

www.$DOMAIN {
	redir https://$DOMAIN{uri} permanent
}
EOF
mkdir -p /var/log/caddy
caddy validate --config /etc/caddy/Caddyfile
# validate runs as root and may create the log file; Caddy itself runs as the caddy user.
chown -R caddy:caddy /var/log/caddy
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

say "9/9 Firewall: only SSH, HTTP and HTTPS"
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status

sleep 2
say "Done"
if curl -fsS http://127.0.0.1:3000/healthz; then echo; echo "App is running."; else echo "App did not answer yet; check: journalctl -u turf -n 50"; fi
IP=$(hostname -I | awk '{print $1}')
echo
echo "Server IP: $IP"
echo "DNS: add two A records at Porkbun, @ and www, both pointing to $IP"
echo "Then open https://$DOMAIN (Caddy fetches the certificate once DNS points here)."
echo
echo "First sign-up as admin with invite code:  $(grep '^ADMIN_INVITE=' $ENV_FILE | cut -d= -f2)"
echo "Logs: journalctl -u turf -f      Deploy log: journalctl -u turf-deploy -n 30"
