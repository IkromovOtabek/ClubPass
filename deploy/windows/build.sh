#!/usr/bin/env bash
# Glavniy kompyuter (Windows) to'plami. Mac/Linux'da yig'iladi, USB bilan yoki yuklab o'rnatiladi.
#   deploy/windows/build.sh          → deploy/windows/out/ClubPass-Glavniy-<versiya>.zip
#   deploy/windows/build.sh linux    → sinov uchun xuddi shu tuzilma, linux-arm64 (test.sh ishlatadi)
# Faqat commit qilingan kod olinadi (ish papkasidagi chala o'zgarishlar to'plamga tushmaydi).
set -euo pipefail
OS="${1:-win}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
DOTNET="${DOTNET:-$(command -v dotnet || echo "$HOME/.dotnet/dotnet")}"
CACHE="${CLUBPASS_CACHE:-$HOME/.clubpass/cache}"
VERSION="$(date +%Y%m%d-%H%M)-$(git -C "$ROOT" rev-parse --short HEAD)"
NAME="ClubPass-Glavniy-$VERSION"
OUT="$HERE/out/$NAME/Glavniy"
SRV="$OUT/server"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$SRV" "$CACHE"

PG=16.16-4 NODE=22.24.0 GARNET=2.2.15 NET=10.0.16 CADDY=2.11.9 MTX=1.22.1

# fetch <kesh nomi> <sha256> <url> — versiya bilan birga summasi ham shu yerda qotirilgan
fetch() {
  [ -f "$CACHE/$1" ] || { echo "Yuklanmoqda: $1"; curl -sSfL "$3" -o "$CACHE/$1.part"; mv "$CACHE/$1.part" "$CACHE/$1"; }
  echo "$2  $CACHE/$1" | shasum -a 256 -c - >/dev/null || { echo "Nazorat summasi mos emas: $CACHE/$1 (o'chirib qayta urining)" >&2; exit 1; }
}
unpack() { mkdir -p "$2"; case "$1" in *.zip) unzip -qo "$CACHE/$1" -d "$2" ;; *) tar -xf "$CACHE/$1" -C "$2" ;; esac; }

GH=https://github.com
if [ "$OS" = win ]; then
  RID=win-x64 PRISMA=windows EXE=.exe
  fetch pg-win.zip 0e826c1a89861d42ebd2cbbb39a98a6ee500e5a4777851b28649351813a9dd96 "https://get.enterprisedb.com/postgresql/postgresql-$PG-windows-x64-binaries.zip"
  fetch node-win.zip 4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366 "https://nodejs.org/dist/v$NODE/node-v$NODE-win-x64.zip"
  fetch garnet-win.zip 4edb21afc42d036b2e7feca27e982377988097428e32d0cdf300c07ca822d42a "$GH/microsoft/garnet/releases/download/v$GARNET/win-x64-based-readytorun.zip"
  fetch dotnet-win.zip 860dbfb87414ca8950ada0b482ece4483fe383bf1ff9e34ddf1194bb72ca2e54 "https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/$NET/aspnetcore-runtime-$NET-win-x64.zip"
  fetch caddy-win.zip ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472 "$GH/caddyserver/caddy/releases/download/v$CADDY/caddy_${CADDY}_windows_amd64.zip"
  fetch mediamtx-win.zip 6e089bab90e6bc95ac1493665935c27c6f0c317df085785f14ed704c366b80a2 "$GH/bluenviron/mediamtx/releases/download/v$MTX/mediamtx_v${MTX}_windows_amd64.zip"
  # Bu havola doim oxirgisini beradi — Microsoft yangilasa summani tekshirib almashtiring
  fetch vc_redist.x64.exe cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b https://aka.ms/vs/17/release/vc_redist.x64.exe
  K=win.zip N=win.zip T=win.zip
  # Faqat server uchun keraklisi (pgAdmin, hujjat va sarlavhalarsiz)
  unzip -qo "$CACHE/pg-win.zip" 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/share/*' 'pgsql/*.txt' -d "$SRV"
else
  RID=linux-arm64 PRISMA=linux-arm64-openssl-3.0.x EXE=
  fetch node-lin.txz 2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152 "https://nodejs.org/dist/v$NODE/node-v$NODE-linux-arm64.tar.xz"
  fetch garnet-lin.txz b340eedce6415e7e1a472e54c90f5cedc28920bd7667cbf961127e867bbe86b8 "$GH/microsoft/garnet/releases/download/v$GARNET/linux-arm64-based.tar.xz"
  fetch dotnet-lin.tgz b858b1e2d93e998f25f8e768a46a1ee45b984f5ccd7f95ec101f49daa193d89c "https://builds.dotnet.microsoft.com/dotnet/aspnetcore/Runtime/$NET/aspnetcore-runtime-$NET-linux-arm64.tar.gz"
  fetch caddy-lin.tgz 5e377cff994fc9362a6fcf695c53f226cfca3a3ef85bd3a3687cf252d6310165 "$GH/caddyserver/caddy/releases/download/v$CADDY/caddy_${CADDY}_linux_arm64.tar.gz"
  fetch mediamtx-lin.tgz 8e87db9faa4f875a1edbae708cfc817ded30ea24a0a249a7f30ae46015d53bf7 "$GH/bluenviron/mediamtx/releases/download/v$MTX/mediamtx_v${MTX}_linux_arm64.tar.gz"
  K=lin.txz N=lin.txz T=lin.tgz
fi
unpack "node-$N" "$STAGE/node"; mkdir -p "$SRV/node"; cp "$(find "$STAGE/node" -name "node$EXE" -type f | head -1)" "$SRV/node/"
unpack "garnet-$K" "$STAGE/garnet"; cp -R "$STAGE/garnet/net10.0" "$SRV/garnet"; rm -rf "$SRV/garnet/Service"
unpack "dotnet-$T" "$SRV/dotnet"
unpack "caddy-$T" "$SRV/caddy"; cp "$HERE/Caddyfile" "$SRV/caddy/"
unpack "mediamtx-$T" "$SRV/mediamtx"; cp "$ROOT/docker/mediamtx.yml" "$SRV/mediamtx/"

echo "Server va panel yig'ilmoqda…"
SRC="$STAGE/src"; mkdir -p "$SRC"
git -C "$ROOT" archive HEAD | tar -x -C "$SRC"
# Prisma: maqsad platforma engine'i; migratsiya CLI'si ham to'plamga kiradi
sed -i.bak "s/provider = \"prisma-client-js\"/provider = \"prisma-client-js\"\n  binaryTargets = [\"native\", \"$PRISMA\"]/" "$SRC/apps/api/prisma/schema.prisma"
node -e 'const f=process.argv[1],p=require(f);p.dependencies.prisma=p.devDependencies.prisma;delete p.devDependencies.prisma;require("fs").writeFileSync(f,JSON.stringify(p,null,2))' "$SRC/apps/api/package.json"
case "$(uname -sm)" in 'Darwin arm64') HOST=darwin-arm64 ;; Darwin*) HOST=darwin ;; *) HOST=debian-openssl-3.0.x ;; esac
export PRISMA_CLI_BINARY_TARGETS="$HOST,$PRISMA" CI=1 NEXT_TELEMETRY_DISABLED=1
cd "$SRC"
# hoisted — pnpm symlink'lari Windows arxivida ishlamaydi
pnpm install --no-frozen-lockfile --prefer-offline --config.node-linker=hoisted --filter "@clubpass/api..." --filter "@clubpass/admin..." >"$STAGE/install.log" 2>&1 || { tail -30 "$STAGE/install.log" >&2; exit 1; }
pnpm --filter @clubpass/shared build
pnpm --filter @clubpass/api build
pnpm --filter @clubpass/api deploy --prod --legacy --config.node-linker=hoisted "$SRV/api" >"$STAGE/deploy.log" 2>&1 || { tail -30 "$STAGE/deploy.log" >&2; exit 1; }
rm -rf "$SRV/api"/{src,test,scripts}
find "$SRV/api" -name .bin -type d -prune -exec rm -rf {} +
find "$SRV/api/node_modules" -type f \( -name "*query_engine-$HOST*" -o -name "schema-engine-$HOST*" \) -delete
(cd apps/admin && NEXT_STANDALONE=1 API_URL=http://127.0.0.1:4000 MEDIA_URL=http://127.0.0.1:8889 NEXT_PUBLIC_API_WS_URL= node "$SRC/node_modules/next/dist/bin/next" build)
cp -RL apps/admin/.next/standalone "$SRV/admin"
cp -R apps/admin/.next/static "$SRV/admin/apps/admin/.next/static"
[ ! -d apps/admin/public ] || cp -R apps/admin/public "$SRV/admin/apps/admin/public"

"$DOTNET" publish "$SRC/apps/agent/src/ClubPass.Server" -c Release -r "$RID" --self-contained -v q \
  -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:DebugType=none -o "$STAGE/svc"
cp "$STAGE/svc/ClubPass.Server$EXE" "$SRV/"

# Ishlashga kerak emas (test rasmlari, yig'gan kompyuterning sharp'i) — hajm va Windows'dagi uzun yo'llar kamayadi
find "$SRV/api/node_modules" "$SRV/admin/node_modules" -type d \( -name __image_snapshots__ -o -name __tests__ -o -path '*/@img/sharp-*' \) -prune -exec rm -rf {} +

mkdir -p "$SRV/agent"
"$DOTNET" build "$SRC/apps/agent/src/ClubPass.Ulash" -c Release -v q -o "$STAGE/ulash"
cp "$STAGE/ulash/ClubPass-ulash.exe" "$SRV/agent/"
for f in ClubPassAgent-win-x64.zip ClubPassAgent-win-x64.zip.json; do
  P="${AGENT_PUBLISH_DIR:-$ROOT/apps/agent/publish}/$f"
  if [ -f "$P" ]; then cp "$P" "$SRV/agent/"; else echo "Ogohlantirish: $P yo'q (apps/agent/installer/publish.sh)" >&2; fi
done
echo "$VERSION" > "$SRV/VERSION"

# To'plam to'liqmi: yetishmagan fayl klubda emas, shu yerda bilinsin
for f in "ClubPass.Server$EXE" "node/node$EXE" "garnet/GarnetServer$EXE" "caddy/caddy$EXE" "mediamtx/mediamtx$EXE" \
  api/dist/main.js api/prisma/schema.prisma api/node_modules/prisma/build/index.js admin/apps/admin/server.js; do
  [ -f "$SRV/$f" ] || { echo "To'plamda yo'q: $f" >&2; exit 1; }
done
[ -n "$(find "$SRV/api/node_modules" -name "*query_engine-$PRISMA*" | head -1)" ] || { echo "Prisma query engine ($PRISMA) yo'q" >&2; exit 1; }
[ -n "$(find "$SRV/api/node_modules" -name "schema-engine-$PRISMA*" | head -1)" ] || { echo "Prisma schema engine ($PRISMA) yo'q" >&2; exit 1; }
[ -z "$(find "$SRV" -type l | head -1)" ] || { echo "To'plamda symlink bor: $(find "$SRV" -type l | head -3)" >&2; exit 1; }

# Windows yo'l chegarasi 260: «Yuklamalar\<arxiv nomi>\Glavniy\server\» ga ~110 belgi qoladi
LONG="$(cd "$SRV" && find . -type f | awk 'length($0) > 142 {print length($0), $0}' | head -3)"
[ -z "$LONG" ] || { echo "Yo'l juda uzun: $LONG" >&2; exit 1; }

if [ "$OS" = win ]; then
  cp "$CACHE/vc_redist.x64.exe" "$HERE/ORNATISH.cmd" "$HERE/README.md" "$OUT/"
  # O'yin kompyuterlariga: glavniyni tarmoqdan o'zi topadi
  mkdir -p "$OUT/Oyin-kompyuterlariga"; cp "$SRV/agent/ClubPass-ulash.exe" "$OUT/Oyin-kompyuterlariga/"
  # Windows PowerShell 5.1 BOM'siz UTF-8'ni noto'g'ri o'qiydi
  for f in install.ps1 restore.ps1; do { printf '\xef\xbb\xbf'; cat "$HERE/$f"; } > "$OUT/$f"; done
  (cd "$HERE/out/$NAME" && rm -f "../$NAME.zip" && zip -qr "../$NAME.zip" Glavniy)
  echo "Tayyor: $HERE/out/$NAME.zip"
else
  echo "Tayyor: $OUT"
fi
