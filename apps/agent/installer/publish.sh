#!/usr/bin/env bash
# Agentni macOS/Linux'da Windows uchun yig'ish (self-contained, bitta exe). Installer'siz:
# natijani Windows'ga ko'chirib, install.ps1 bilan o'rnatiladi.
#   apps/agent/installer/publish.sh [x64|arm64]
set -euo pipefail
ARCH="${1:-x64}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/publish/win-$ARCH"
DOTNET="${DOTNET:-$(command -v dotnet || echo "$HOME/.dotnet/dotnet")}"

"$DOTNET" test "$ROOT/tests/ClubPass.Core.Tests" -c Release
for p in ClubPass.Service ClubPass.Shell; do
  "$DOTNET" publish "$ROOT/src/$p" -c Release -r "win-$ARCH" --self-contained \
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -p:DebugType=none -o "$OUT"
done
cp "$ROOT/installer/install.ps1" "$OUT/"
echo "Publish: $OUT"
