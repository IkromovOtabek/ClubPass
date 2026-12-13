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
cp "$ROOT/installer/install.ps1" "$ROOT/installer/upgrade.ps1" "$OUT/"
# Kameralar relay'i uchun ffmpeg.exe (LGPL/GPL build, masalan gyan.dev "essentials"): FFMPEG_EXE=<yo'l>
# yoki installer/ffmpeg/ffmpeg.exe. Bo'lmasa agent kamerani tekshiradi, lekin video uzatmaydi (FFMPEG_MISSING).
FFMPEG_SRC="${FFMPEG_EXE:-$ROOT/installer/ffmpeg/ffmpeg.exe}"
if [ -f "$FFMPEG_SRC" ]; then
  cp "$FFMPEG_SRC" "$OUT/ffmpeg.exe"
  echo "ffmpeg: $FFMPEG_SRC"
else
  echo "Ogohlantirish: ffmpeg.exe topilmadi ($FFMPEG_SRC) — kameralar video uzatmaydi" >&2
fi
echo "Publish: $OUT"

# Admin paneldan yuklab olinadigan arxiv (.env: AGENT_DOWNLOAD_FILE=../agent/publish/ClubPassAgent-win-<arch>.zip).
# Ichida bitta papka — Windows'da "Extract All" Yuklamalar\ClubPassAgent-win-<arch> ga chiqaradi.
NAME="ClubPassAgent-win-$ARCH"
ZIP="$ROOT/publish/$NAME.zip"
STAGE="$(mktemp -d)"
cp -R "$OUT" "$STAGE/$NAME"
rm -f "$ZIP"
(cd "$STAGE" && zip -qr "$ZIP" "$NAME")
rm -rf "$STAGE"
# Avto-yangilash uchun versiya (server sha256'ni o'zi hisoblaydi): arxiv bilan birga serverga ko'chiriladi
VERSION="$(sed -n 's:.*<Version>\(.*\)</Version>.*:\1:p' "$ROOT/Directory.Build.props" | head -1)"
printf '{"version":"%s"}\n' "$VERSION" > "$ZIP.json"
# Logoli ulash exe'si (.NET Framework 4.8, ~80 KB): panel klub tokenini oxiriga yozib beradi.
# Serverga arxiv yoniga joylanadi (GET app/agent/connector).
"$DOTNET" build "$ROOT/src/ClubPass.Ulash" -c Release -o "$ROOT/publish/ulash"
cp "$ROOT/publish/ulash/ClubPass-ulash.exe" "$ROOT/publish/ClubPass-ulash.exe"
echo "Ulash: $ROOT/publish/ClubPass-ulash.exe (arxiv yoniga joylang)"
echo "Arxiv: $ZIP (versiya $VERSION; serverga $NAME.zip.json bilan birga joylang)"
