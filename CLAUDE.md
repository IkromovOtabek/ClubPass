# ClubPass — Claude Code qoidalari

Reja va bosqichlar: [PLAN.md](PLAN.md). Bosqichni "Tayyor bo'lish mezonlari" bajarilmaguncha yopma.

## Buyruqlar

- `pnpm install` — bog'liqliklar
- `pnpm db:up` / `pnpm db:down` — Postgres (5441) va Redis (6381) Docker'da
- `pnpm dev` — barcha ilovalar (api: http://localhost:4000, Mini App: http://localhost:5173)
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
- Prisma: `pnpm --filter @clubpass/api prisma:migrate`, `prisma:generate`, `db:seed` (klub egasi: `.env`'dagi `SEED_OWNER_LOGIN`/`SEED_OWNER_PASSWORD`; dev xodimlar `admin` (ADMIN) va `kassir` (CASHIER) — parol o'sha)
- Swagger: http://localhost:4000/docs
- Testlar alohida `clubpass_test` bazada va Redis'ning 1-bazasida ishlaydi (vitest globalSetup o'zi yaratadi va tozalaydi), `pnpm db:up` kerak.
- Soxta agent: `pnpm --filter @clubpass/api fake-agent -- --key dev-agent-pc-1 [--qr]` (seed PC 1–5 uchun `dev-agent-pc-<n>` kalitlari; stdin: `end`, `menu`, `order <N> [soni] [cash|wallet]`, `q`; `--qr` — terminalda QR).
- Windows agent (.NET 8, `apps/agent`, pnpm'dan tashqari): SDK `~/.dotnet` (`export PATH="$HOME/.dotnet:$PATH"`). `dotnet test apps/agent/tests/ClubPass.Core.Tests`, `dotnet build apps/agent/ClubPass.Agent.sln` (Windows loyihalari Mac'da ham yig'iladi), `apps/agent/installer/publish.sh [x64|arm64]`. Yadroni Windows'siz sinash: `dotnet run --project apps/agent/tools/ClubPass.DevAgent -- run --key dev-agent-pc-2`. Batafsil: `apps/agent/README.md`. Shell dizayni Neon (`/pc-preview` bilan bir xil; eski ko'rinish `/pc-preview/legacy`): `Texts.cs` (uz/ru), `HudBar.cs`, `Visuals.cs` (fon, QR, tarmoq), `QuickSettings.cs` (Windows sozlamalari, sessiya oxirida `Reset`), `TimeAlerts.cs` (30/20/10 daqiqa). Ko'rinishni faqat Windows'da tekshirish mumkin.
- Platforma super admini: `pnpm --filter @clubpass/api create-superadmin -- --login <login> [--name <ism>] [--revoke]` (parol so'raladi yoki `SUPERADMIN_PASSWORD`; ochiq API yo'q). Dev seed: `super` (parol egasiniki). Panel: `/platform`; ro'yxatdan o'tish: `/register`; filiallar: `/branches`.
- Dev balans: `pnpm --filter @clubpass/api dev:topup -- --tg <telegramId> --sum 50000` (MANUAL ledger yozuvi).
- Admin panel: `http://localhost:3100` (`pnpm dev` ichida; alohida: `pnpm --filter @clubpass/admin dev`).
- Mijoz kompyuteri ekrani (dev, Windows'siz): `http://localhost:3100/pc-preview?key=dev-agent-pc-3` — brauzerdagi agent (qulf/QR, o'yinlar, sessiya paneli, buyurtma). Har rolni alohida tabda: `owner.localhost:3100`, `admin.localhost:3100`, `kassir.localhost:3100`.
- Kompyuter ekrani foni: `Club.pcBackground` (tayyor fon kaliti `PC_BACKGROUND_PRESETS`, yuklangan rasm `asset:<uuid>` yoki https havola; yuklash `POST clubs/:clubId/background` multipart `file` (OWNER, JPG/PNG/WEBP magic bytes, 5 MB) → `ClubAsset` jadvali (bazada), ochiq `GET assets/:id` (immutable kesh); boshqa fonga o'tilganda eski fayllar o'chadi; null — neon). `PATCH clubs/:clubId {pcBackground}` (OWNER) → agentlarga `agent.config {adminPin, background}`. Ilovani yuklab olish QR'i: `GET app/download` (ochiq) — User-Agent bo'yicha `APP_IOS_URL`/`APP_ANDROID_URL`, bo'sh bo'lsa Telegram bot.
- PC ekrani (`/pc-preview`): o'yinlar `Game.groupName` bo'yicha guruhlanadi (katalogda `group`); qolgan vaqt 30/20/10 daqiqadan o'tganda ovoz + ekran ogohlantirishi (`pc-hud.tsx`, `lib/speech.ts` — uz/tr ovozi bo'lmasa faqat signal); chap tepada sana va internet tezligi (`GET agent/speedtest`, 512 KB, interceptor'siz `res.end`). Admin: yangi buyurtma va sessiya tugashi (vaqt tugadi / o'zi yakunladi) ovozli xabari (`lib/realtime.tsx`).
- Mini App brauzerda (dev): `http://localhost:5173/?id=<tgId>&name=<ism>&startapp=pc_<token>` — initData'ni Vite plagini imzolaydi. Haqiqiy Telegram sinovi: README.

## Arxitektura eslatmalari

- Sessiya/billing: `sessions/sessions.service.ts` — start, end, `chargeNextMinute`. Har daqiqada o'sha daqiqa boshida (`paidUntil`) amal qiladigan tarif qayta tanlanadi — kunduzgi/tungi oyna sessiya o'rtasida almashadi (`Session.pricePerMinute/tariffId` yangilanadi, tick'da `pricePerMinute`). Daqiqa `paidUntil`'dan 5 s oldin yechiladi; agent uzilgan bo'lsa yoki `paidUntil` 30 s'dan ko'p o'tib ketgan bo'lsa — yechimsiz `AGENT_OFFLINE`.
- Billing worker — BullMQ job scheduler (`BILLING_TICK_SEC`). Testlarda o'chiq: `ClockService` soxta soat bilan almashtiriladi va `BillingService.processDue()` qo'lda chaqiriladi.
- Agent ulanishlari xotirada (`RealtimeService`) — MVP bitta API instansiyasi uchun. Ko'p instansiyada Socket.IO Redis adapter kerak.
- QR: skanerlangan token (`GET sessions/qr/:token`) shu foydalanuvchiga `QR_CLAIM_TTL_SEC` (120 s) band qilinadi, agent ekraniga yangi QR chiqadi. Start faqat band qilgan foydalanuvchi uchun ishlaydi.
- Bot (grammY, `bot/bot.service.ts`): `TELEGRAM_BOT_MODE=off|polling`. Testlarda o'chiq; handler'lar `registerBotHandlers` orqali tarmoqsiz testlanadi. Xabarnomalar — `NotificationsService` (xato billing'ni to'xtatmaydi).
- Mini App (`apps/miniapp`): Vite + React, rasmiy `telegram-web-app.js` (tema CSS o'zgaruvchilari, MainButton/BackButton). Matnlar `src/i18n/uz.ts`'da. Ruscha: `src/i18n/ru.ts` (tuzilma bir xil, TS tekshiradi); til — saqlangan tanlov yoki Telegram `language_code`, almashtirgich bosh sahifada. Brauzer bundle'iga zod tushmasligi uchun `@clubpass/shared/format` subpath'idan import qiling.
- Agent kaliti DB'da sha256 hash. `paidUntil` imzosi: HMAC(sha256(agentKey), `pcId|sessionId|paidUntilMs`).
- Agent ro'yxatdan o'tishi: `POST clubs/:clubId/pcs/:pcId/pairing-code` (Redis, `AGENT_PAIRING_TTL_SEC`, bir martalik) → `POST agent/pair` yangi kalit beradi.
- PC buyruqlari `POST clubs/:clubId/pcs/:pcId/command`: `lock` (faol sessiyani ADMIN bilan yopadi), `unlock` (sessiyasiz ochish → MAINTENANCE), `reboot`. `shutdown` — o'chirish (`pc.shutdown`); `wake` — Wake-on-LAN: server bulutda, shuning uchun `pc.wake {targetPcId, mac}` klubdagi 3 tagacha yoniq agentga (relay) boriladi, ular magic packet yuboradi (`sessions/pc-power.service.ts`). O'chiq PC'ga (MAC ma'lum) `cash-session` — yoqiladi va Redis'da kutilayotgan start saqlanadi (`PENDING_START_TTL_SEC`), agent ulanganda sessiya avtomatik ochiladi.
- PC holati: agent `agent.health {macAddress?, cpuTempC, diskFreePct, ramUsedPct, mouse, keyboard, pingMs}` (har daqiqada) → `Pc.health/healthAt/macAddress`, adminga `pc.health` + `pcIssues()` (shared) nosozliklari. Dev PC ekranida nosozlikni simulyatsiya qilish va WoL tablar orasida `BroadcastChannel` bilan. `PATCH ... {maintenance}` agentga `pc.lock {maintenance}` yuboradi.
- Texnik rejim PIN'i: `Club.agentPinHash` (PBKDF2, `clubs/agent-pin.ts`), agentga `agent.ready.config` va `agent.config` bilan boradi (offline tekshirish uchun). Javobda faqat `hasAgentPin`.
- Naqd sessiya: `POST clubs/:clubId/pcs/:pcId/cash-session {prepaidMinutes? | prepaidAmount?}` (summa berilsa daqiqalar tarifdan: `prepaidAmount / pricePerMinute`, `Session.prepaidAmount` agentga `session.start` bilan boradi) — ochiq kassa smenasi shart; `Session.payMode=CASH`, `userId=null`, daqiqalar hamyonsiz hisoblanadi (billing o'sha `chargeNextMinute`), `prepaidMinutes` tugasa `PREPAID_OVER`. Yopish: `POST .../pcs/:pcId/session/end` yoki agentdagi "Chiqish".
- Paketlar (`Package`, zona bo'yicha; `clubs/:clubId/packages`, `sessions/package-timing.ts`): `durationMin` yoki `endsAtMin` (aniq tugash, masalan 08:00), ixtiyoriy sotuv oynasi `availableFrom/ToMin`. Start (`POST sessions/start {packageId}` yoki `cash-session {packageId}`): narx bir martada (hamyon — `session:<id>:package` SESSION_CHARGE; naqd — `totalCharged`/`prepaidAmount`), `chargedMinutes`=paket daqiqalari, `paidUntil`=paket oxiri. Keyin billing odatdagidek: hamyon — daqiqalik davom etadi, naqd — `prepaidMinutes` tugab PREPAID_OVER. `Session.packageName/packagePrice` nusxa.
- Kassa smenasi (`cash/shifts.service.ts`): klubda bitta ochiq smena (qisman unique indeks). Yopilganda kutilgan naqd = boshlang'ich + naqd sessiyalar + to'langan naqd buyurtmalar + naqd to'ldirishlar; ochiq naqd sessiya yoki to'lanmagan naqd buyurtma bo'lsa yopilmaydi.
- Bar: `catalog/` (o'yinlar `games`, menyu `menu`; o'zgarsa agentlarga `catalog.updated`), `orders/` (agent `order.create` → WALLET darhol `ORDER_CHARGE`, bekorda `REFUND`; CASH — admin `pay` qiladi, smenaga). Narx/nom `OrderItem`ga nusxalanadi.
- Admin bloklari joylashuvi: `components/block-grid.tsx` (12 ustunli to'r, tahrirlash rejimida HTML5 drag bilan tartib, o'ng chetdan pointer bilan kenglik 3–12, yashirish), xodim bo'yicha `User.uiLayout` — `GET/PUT admin/me/ui-layout` (`uiLayoutSchema`). Zal, Kassa, Hisobotlar, Sozlamalar shu bilan. Qo'llanma: `/guide` — klubni noldan ulash, qadamlar holatdan avtomatik belgilanadi.
- Admin panel (`apps/admin`, Next.js): barcha sahifalar client-side, token `localStorage`da; HTTP — Next rewrites (`/api/*` → API), WS — to'g'ridan-to'g'ri `/admin`. Hodisalar TanStack Query keshini yangilaydi (`lib/realtime.tsx`). Matnlar `src/i18n/uz.ts` va `ru.ts` (`Dictionary` — kalitlar to'liqligini TS tekshiradi); til `setLocale` (localStorage), `LocaleGate` daraxtni qayta chizadi, birinchi chizish doim uz (hydration). Next 16: dev-server ishlab turganda `next build` ishlatma.
- Xodimlar: `clubs/:clubId/staff` — GET (MANAGERS), POST/PATCH/DELETE (faqat OWNER; egasining yozuvi himoyalangan, rol faqat ADMIN|CASHIER). O'chirilgan xodim keyingi so'rovda 403 (ClubRolesGuard har so'rovda Staff'ni tekshiradi).
- Kassir: `GET clubs/:clubId/customers?q=` (telefon/Telegram ID/ism), `POST .../customers/:userId/topup {amount, requestId}` — ochiq smena shart, `requestId` = `Payment.externalId` (takror bosishdan himoya), TOPUP ledger.
- Hisobotlar: `GET clubs/:clubId/sessions` (filtr + cursor), `GET .../reports/summary?from&to` (MANAGERS; kunlar klub `timezone`ida, `common/zoned-date.ts`). Daromad = sessiyalar + bar; naqd to'ldirish daromad emas.
- Onlayn to'ldirish (`payments/`): Mini App `POST me/payments {provider, amount}` → PENDING `Payment` + checkout havolasi (`GET me/payments/options` — ulangan provayderlar va chegaralar; telefon shart). Callback'lar ochiq, himoya — imzo: Click `POST payments/click/prepare|complete` (MD5 sign_string, `merchant_trans_id`=Payment.id, `merchant_prepare_id`=Payment.seq), Payme `POST payments/payme` (JSON-RPC, Basic `Paycom:<PAYME_KEY>`, `account.payment_id`). Javob doim HTTP 200. Hamyonga faqat `PaymentsService.complete()` (TOPUP, `payment:<id>` kaliti — takroriy callback ikki marta yozmaydi); Payme bajarilgandan keyin bekor — `TOPUP_REVERSAL` (balans yetmasa -31007). Provayder kalitlari `.env`da; kalit yo'q provayder o'chiq.
- .NET agent WS nomlari `ClubPass.Core/Protocol/AgentEvents.cs`da `ws-events.ts` nusxasi — `ProtocolParityTests` mosligini tekshiradi; hodisa qo'shsangiz ikkalasini ham yangilang.

- Platforma (`platform/`): `Club.status` TRIAL|ACTIVE|SUSPENDED + `trialEndsAt` → `clubAccessState()` (shared; TRIAL muddati o'tsa TRIAL_EXPIRED). Bloklangan klub: `ClubRolesGuard` 403 `code: CLUB_BLOCKED`, agent ulanmaydi, yangi sessiya ochilmaydi (`loadStartContext`); ochiq sessiyalar tugaydi. `GET clubs` bloklangan klubni ham qaytaradi (panel bloklash ekrani). Ro'yxatdan o'tish `POST auth/register-club` (ochiq, throttle; `CLUB_REGISTRATION_ENABLED`, `CLUB_TRIAL_DAYS`=7) → TRIAL klub + OWNER. Filial `POST clubs` (OWNER): holat egasining boshqa klublaridan, sinov muddatini uzaytirmaydi. `GET clubs/overview` — filiallar bugungi ko'rsatkichlari. Super admin: `User.isSuperAdmin` (`@SuperAdminAuth()`, har so'rovda bazadan), `platform/clubs|stats`, `PATCH platform/clubs/:clubId`.

## Qoidalar

- Monorepo: pnpm + Turborepo. Umumiy tsconfig/eslint — `packages/config`.
- Pul har doim BigInt (tiyin). Float ishlatma.
- Wallet balansi faqat WalletService orqali, tranzaksiya ichida va LedgerEntry bilan o'zgaradi.
- Billing va vaqt hisobi faqat serverda. Agentdan kelgan vaqtga ishonma.
- WS event nomlari va DTO sxemalari faqat `packages/shared`'da (zod) e'lon qilinadi.
- Har bir yangi endpoint: DTO validatsiya + rol tekshiruvi + clubId bo'yicha cheklov + test.
  - Admin: `@AdminAuth(...rollar)` + route'da `:clubId`; ichki obyektlarni `ClubScopeService` bilan tekshir.
  - Mijoz: `@TelegramAuth()` + `@CurrentTgUser()`.
  - Body/query: `ZodValidationPipe(schema)` + `@ApiZodBody(schema)`; pul API'da raqamli satr (tiyin).
- UI matnlari o'zbek tilida, i18n kalitlari orqali yoziladi (hardcode qilinmaydi).
- Kommitlar: Conventional Commits (xabar o'zbekcha). Ish `main` branch'da olib boriladi.
- Sirlar faqat `.env`'da saqlanadi. `.env.example`'ni yangilab bor.
