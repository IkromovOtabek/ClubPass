#!/usr/bin/env bash
# Klub serverini birinchi marta o'rnatish (Ubuntu, Docker o'rnatilgan):
#   sudo ./install.sh 192.168.1.10
# IP — serverning klub tarmog'idagi doimiy manzili.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DIR="${CLUBPASS_DIR:-/opt/clubpass}"
IP="${1:-}"
[[ "$IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { echo "Foydalanish: sudo ./install.sh <server IP>" >&2; exit 1; }
docker compose version >/dev/null || { echo "Docker o'rnatilmagan" >&2; exit 1; }
[ ! -e "$DIR/.env" ] || { echo "$DIR allaqachon o'rnatilgan — yangilash uchun ./update.sh" >&2; exit 1; }

mkdir -p "$DIR/backups"
cp -R "$SRC"/{compose.yml,Caddyfile,mediamtx.yml,backup.sh,restore.sh,update.sh,agent} "$DIR/"
secret() { od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; }
umask 077
cat > "$DIR/.env" <<EOF
SERVER_IP=$IP
CLUBPASS_VERSION=$(cat "$SRC/VERSION")
DB_PASSWORD=$(secret)
JWT_SECRET=$(secret)
TELEGRAM_BOT_TOKEN=0:$(secret)
MEDIA_AUTH_SECRET=$(secret)
EOF

echo "Image'lar yuklanmoqda (bir necha daqiqa)…"
gunzip -c "$SRC/images.tar.gz" | docker load
cd "$DIR"
docker compose up -d --wait

# Har kecha 05:30 da zaxira
if [ -d /etc/cron.d ]; then
  echo "30 5 * * * root $DIR/backup.sh >> $DIR/backups/backup.log 2>&1" > /etc/cron.d/clubpass-backup
  chmod 644 /etc/cron.d/clubpass-backup
fi
echo "Tayyor. Panel: https://$IP/register   Sertifikat: http://$IP/ca.crt"
