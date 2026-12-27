#!/usr/bin/env bash
# Yangi to'plam bilan yangilash (USB'dan, yangi to'plam papkasida): sudo ./update.sh
# Avval baza zaxirasi olinadi. .env, baza va litsenziya joyida qoladi.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DIR="${CLUBPASS_DIR:-/opt/clubpass}"
[ -e "$DIR/.env" ] || { echo "O'rnatilmagan — ./install.sh" >&2; exit 1; }
[ -e "$SRC/images.tar.gz" ] || { echo "Yangi to'plam papkasidan ishga tushiring" >&2; exit 1; }
VERSION="$(cat "$SRC/VERSION")"

CLUBPASS_DIR="$DIR" "$SRC/backup.sh"
gunzip -c "$SRC/images.tar.gz" | docker load
cp -R "$SRC"/{compose.yml,Caddyfile,mediamtx.yml,backup.sh,restore.sh,update.sh,agent} "$DIR/"
sed -i.old "s/^CLUBPASS_VERSION=.*/CLUBPASS_VERSION=$VERSION/" "$DIR/.env"
cd "$DIR"
docker compose up -d --wait
echo "Yangilandi: $VERSION"
