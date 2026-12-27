#!/usr/bin/env bash
# Zaxiradan tiklash: sudo ./restore.sh backups/clubpass-....tar.gz
# DIQQAT: joriy baza o'rniga zaxiradagi yoziladi (avval joriysidan ham zaxira olinadi).
set -euo pipefail
DIR="${CLUBPASS_DIR:-/opt/clubpass}"
FILE="$(cd "$(dirname "${1:?zaxira fayli kerak}")" && pwd)/$(basename "$1")"
cd "$DIR"
read -r -p "Joriy ma'lumotlar $(basename "$FILE") bilan almashtiriladi. Davom etish uchun HA deb yozing: " ok
[ "$ok" = "HA" ] || exit 1
./backup.sh
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -C "$TMP" -xzf "$FILE"
docker compose cp "$TMP/local-server.json" api:/data/local-server.json
docker compose stop api admin
docker compose exec -T postgres pg_restore -U clubpass -d clubpass --clean --if-exists --single-transaction < "$TMP/db.dump"
docker compose up -d --wait
echo "Tiklandi"
