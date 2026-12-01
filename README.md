# ClubPass

Kompyuter klublari uchun QR orqali kirish va daqiqalik billing tizimi. Reja: [PLAN.md](PLAN.md).

## Ishga tushirish

```bash
pnpm install
cp .env.example .env
pnpm db:up
pnpm --filter @clubpass/api prisma:deploy
pnpm --filter @clubpass/api db:seed
pnpm dev
```

- API: http://localhost:4000/health, Swagger: http://localhost:4000/docs
- Mini App (dev): http://localhost:5173

## Mini App'ni brauzerda sinash (Telegram'siz)

Dev rejimda Mini App Telegram'dan tashqarida ochilsa, initData'ni Vite serveri `.env`'dagi bot tokeni
bilan o'zi imzolaydi (faqat `localhost`'dan, tunnel orqali emas).

1. Soxta agent: `pnpm --filter @clubpass/api fake-agent -- --key dev-agent-pc-1` — terminalda QR havolasi chiqadi.
2. Brauzerda: `http://localhost:5173/?id=900000001&name=Ali&startapp=pc_<token>`
   (`id` — soxta Telegram foydalanuvchi ID'si, `startapp` — havoladagi `pc_...` qismi).

## Haqiqiy Telegram'da sinash (test bot + tunnel)

Bir marta sozlanadi:

1. Telegram'da **@BotFather** → `/newbot` → bot nomi va username. Bergan tokenni `.env`'ga yozing:
   `TELEGRAM_BOT_TOKEN=...`, `TELEGRAM_BOT_USERNAME=<bot username, @siz>`.
2. Tunnel (Mini App HTTPS'da bo'lishi shart). Ikkalasidan biri:
   - `cloudflared tunnel --url http://localhost:5173` → `https://xxxx.trycloudflare.com`
   - `ngrok http 5173` → `https://xxxx.ngrok-free.app` (bepul ngrok birinchi ochilishda ogohlantirish sahifasi ko'rsatadi — "Visit Site")
3. @BotFather → `/newapp` → botni tanlang → nom, tavsif, 640×360 rasm → **Web App URL**: tunnel manzili →
   **short name**: `app` (`.env`'dagi `TELEGRAM_MINIAPP_NAME` bilan bir xil).
4. `.env`: `TELEGRAM_BOT_MODE=polling`, `MINIAPP_URL=<tunnel manzili>`. `pnpm dev`'ni qayta ishga tushiring —
   logda `Bot ishga tushdi: @...` chiqadi.

Tunnel manzili har ishga tushganda o'zgarsa, 3–4-qadamdagi URL'ni yangilang (`/myapps` → Edit Web App URL).

Sinov:

1. Botga `/start` yozing → "ClubPass'ni ochish" tugmasi.
2. Balansni to'ldiring (Click/Payme Bosqich 6'da): `pnpm --filter @clubpass/api dev:topup -- --tg <telegram ID> --sum 50000`
   (o'z Telegram ID'ingizni @userinfobot ko'rsatadi; avval botga `/start` yozilgan bo'lsin). Telefonni Mini App'dagi
   "Hamyon → Raqamni ulashish" bilan ulashing.
3. `pnpm --filter @clubpass/api fake-agent -- --key dev-agent-pc-1 --qr` — QR terminalda chiziladi.
4. Telefon kamerasi yoki Mini App'dagi "QR kodni skanerlash" bilan skanerlang → "Boshlash" → agent logida
   `EKRAN OCHIQ`. Balans 5 daqiqaga tushganda va sessiya tugaganda bot xabar yuboradi.

## Windows agent

`apps/agent` — .NET 8 agent (Windows xizmati + qulf ekrani). Yig'ish, Mac'da sinash va Windows VM'da tekshiruv
ro'yxati: [apps/agent/README.md](apps/agent/README.md).
