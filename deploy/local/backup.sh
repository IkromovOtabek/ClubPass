#!/usr/bin/env bash
# Baza, litsenziya holati va .env zaxirasi. Oxirgi 30 tasi saqlanadi.
# BACKUP_COPY_DIR (masalan ulangan USB disk) .env'da berilsa, nusxa u yerga ham yoziladi.
set -euo pipefail
DIR="${CLUBPASS_DIR:-/opt/clubpass}"
cd "$DIR"
umask 077
mkdir -p backups
STAMP="$(date +%Y%m%d-%H%M%S)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
docker compose exec -T postgres pg_dump -U clubpass -Fc clubpass > "$TMP/db.dump"
docker compose exec -T api cat /data/local-server.json > "$TMP/local-server.json"
cp .env "$TMP/env"
FILE="backups/clubpass-$STAMP.tar.gz"
tar -C "$TMP" -czf "$FILE.tmp" db.dump local-server.json env
mv "$FILE.tmp" "$FILE"
ls -1t backups/clubpass-*.tar.gz | tail -n +31 | while read -r f; do rm -f "$f"; done
COPY="$(sed -n 's/^BACKUP_COPY_DIR=//p' .env)"
if [ -n "$COPY" ]; then
  if [ -d "$COPY" ]; then cp "$FILE" "$COPY/"; else echo "Ogohlantirish: $COPY topilmadi, nusxa yozilmadi" >&2; fi
fi
echo "Zaxira: $DIR/$FILE"
