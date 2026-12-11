#!/usr/bin/env bash
# UzbekVoice TTS kalitini .env'ga yozadi (va ixtiyoriy sinaydi).
# Ishlatish: apps/api/scripts/set-uzbekvoice-key.sh [--model lola] [--env path/.env] [--no-test]
# Kalit yashirin so'raladi yoki UZBEKVOICE_API_KEY muhit o'zgaruvchisidan olinadi.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
ENV_FILE="$ROOT/.env"
MODEL=""
TEST=1

while [ $# -gt 0 ]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    --env) ENV_FILE="$2"; shift 2 ;;
    --no-test) TEST=0; shift ;;
    *) echo "Noma'lum parametr: $1" >&2; exit 1 ;;
  esac
done

case "$MODEL" in
  ""|lola|shoira|kamola|jasur|sevinch) ;;
  *) echo "Model: lola | shoira | kamola | jasur | sevinch" >&2; exit 1 ;;
esac

KEY="${UZBEKVOICE_API_KEY:-}"
if [ -z "$KEY" ]; then
  read -r -s -p "UzbekVoice API kaliti: " KEY; echo
fi
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
[ -n "$KEY" ] || { echo "Kalit bo'sh" >&2; exit 1; }

touch "$ENV_FILE"
chmod 600 "$ENV_FILE"

# KEY=VALUE qatorini almashtiradi yoki oxiriga qo'shadi (qiymat argv/sed'ga tushmaydi)
set_var() {
  local name="$1" value="$2" tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  NAME="$name" VALUE="$value" awk '
    BEGIN { n = ENVIRON["NAME"]; v = ENVIRON["VALUE"]; done = 0 }
    $0 ~ "^" n "=" { if (!done) { print n "=" v; done = 1 }; next }
    { print }
    END { if (!done) print n "=" v }
  ' "$ENV_FILE" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

set_var UZBEKVOICE_API_KEY "$KEY"
[ -n "$MODEL" ] && set_var UZBEKVOICE_MODEL "$MODEL"
echo "✓ $ENV_FILE yangilandi (kalit: ${KEY:0:4}…${KEY: -4})"

if [ "$TEST" = 1 ]; then
  URL="$(grep -E '^UZBEKVOICE_URL=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  URL="${URL:-https://uzbekvoice.ai/api/v1/tts}"
  USE_MODEL="${MODEL:-$(grep -E '^UZBEKVOICE_MODEL=' "$ENV_FILE" | tail -1 | cut -d= -f2- | awk '{print $1}' || true)}"
  USE_MODEL="${USE_MODEL:-lola}"
  echo "Sinov so'rovi: $URL (model: $USE_MODEL)…"
  # Sarlavha stdin orqali — kalit jarayonlar ro'yxatida ko'rinmaydi
  CODE="$(printf 'Authorization: %s\n' "$KEY" | curl -sS -o /dev/null -w '%{http_code}' \
    --max-time 30 -X POST "$URL" -H @- -H 'Content-Type: application/json' \
    --data '{"text":"Salom, ClubPass","model":"'"$USE_MODEL"'","blocking":"true"}' || echo 000)"
  if [ "$CODE" = 200 ]; then
    echo "✓ Kalit ishlayapti (HTTP 200)"
  else
    echo "✗ Sinov muvaffaqiyatsiz: HTTP $CODE (kalit .env'da saqlandi, tekshirib ko'ring)" >&2
  fi
fi

echo "API'ni qayta ishga tushiring (pnpm dev), shunda yangi kalit o'qiladi."
