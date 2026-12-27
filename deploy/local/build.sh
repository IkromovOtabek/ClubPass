#!/usr/bin/env bash
# Internetsiz klub uchun to'plam (internet bor kompyuterda yig'iladi, USB bilan olib boriladi).
#   deploy/local/build.sh [amd64|arm64]
# Natija: deploy/local/out/clubpass-local-<versiya>-<arch>.tar
set -euo pipefail
ARCH="${1:-amd64}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
VERSION="$(date +%Y%m%d-%H%M)"
NAME="clubpass-local-$VERSION-$ARCH"
OUT="$HERE/out/$NAME"
mkdir -p "$OUT/agent"

for t in api admin; do
  docker build --platform "linux/$ARCH" -f "$HERE/Dockerfile" --target "$t" -t "clubpass-local-$t:$VERSION" "$ROOT"
done
BASE=(postgres:16-alpine redis:7-alpine caddy:2-alpine bluenviron/mediamtx:1.22.1)
for i in "${BASE[@]}"; do docker pull --platform "linux/$ARCH" "$i"; done
docker save --platform "linux/$ARCH" "clubpass-local-api:$VERSION" "clubpass-local-admin:$VERSION" "${BASE[@]}" | gzip > "$OUT/images.tar.gz"

cp "$HERE"/{compose.yml,Caddyfile,install.sh,update.sh,backup.sh,restore.sh,README.md} "$ROOT/docker/mediamtx.yml" "$OUT/"
echo "$VERSION" > "$OUT/VERSION"
# Windows agent: panel → «Kompyuter qo'shish» shu fayllarni beradi
for f in ClubPassAgent-win-x64.zip ClubPassAgent-win-x64.zip.json ClubPass-ulash.exe; do
  if [ -f "$ROOT/apps/agent/publish/$f" ]; then cp "$ROOT/apps/agent/publish/$f" "$OUT/agent/"
  else echo "Ogohlantirish: apps/agent/publish/$f yo'q (apps/agent/installer/publish.sh)" >&2; fi
done
tar -C "$HERE/out" -cf "$HERE/out/$NAME.tar" "$NAME"
echo "Tayyor: $HERE/out/$NAME.tar"
