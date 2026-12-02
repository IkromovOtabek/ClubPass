# ClubPass — MVP reja (Claude Code uchun)

Ishchi nom: ClubPass (keyin o'zgartirish mumkin). Bu fayl Claude Code uchun yo'riqnoma. Har bir bosqichni alohida bajar, bosqich oxiridagi "Tayyor bo'lish mezonlari" bajarilmaguncha keyingisiga o'tma.

## 1. Loyiha maqsadi

Kompyuter klublari uchun ekosistema:

- Klubdagi har bir kompyuterda ClubPass Agent (Windows shell) o'rnatilgan, kompyuter qulflangan holda turadi va ekranda QR kod ko'rsatadi.
- Mijoz QR kodni Telegram Mini App orqali skaner qiladi → kompyuter ochiladi.
- Foydalanish vaqti uchun pul mijozning ichki hamyonidan daqiqa bo'yicha yechiladi.
- Hamyon Click / Payme orqali to'ldiriladi.
- Bitta akkaunt barcha hamkor klublarda ishlaydi.
- Klub egasi admin panel orqali kompyuterlar, tariflar, sessiyalar va daromadni boshqaradi.
- Kompyuterda oddiy Windows ish stoli emas — ClubPass o'yin ish stoli (launcher): faqat klub ruxsat bergan o'yin va dasturlar.
- Mijoz o'rnidan ovqat/ichimlik buyurtma qiladi (hamyondan yoki joyida naqd), admin uni panelda qabul qiladi.
- Admin PC'ni o'zi ham ochishi mumkin (naqd to'laydigan mijoz uchun); smena yopilganda kassa jami hisoblanadi.

## 2. MVP doirasi

**Kiradi:**

- Mijoz: Telegram orqali ro'yxatdan o'tish, hamyon, QR orqali kirish, sessiyani tugatish, tarix.
- Agent: ekranni qulflash (PC raqami + QR), server buyrug'i bilan ochish/yopish; ochiq rejimda o'yin ish stoli (launcher) va o'ng burchakdagi doimiy panel (foydalanilgan daqiqa, balans/summa, buyurtma, "Chiqish").
- Backend: auth, klublar, zonalar, tariflar, kompyuterlar, sessiyalar, billing, hamyon (ledger), to'lovlar.
- Admin panel: klub sozlamalari, PC'lar holati (real vaqt), tariflar, sessiyalar, hisobotlar, qo'lda balans to'ldirish (kassir), PC'ni naqd sessiyaga ochish, o'yinlar katalogi, ovqat menyusi, buyurtmalar, kassa smenasi (ochish/yopish, jami).

**Kirmaydi (keyinroq):** bron qilish, ombor (mahsulot qoldig'i) hisobi, turnirlar, loyallik ballari, klublar xaritasi, native mobil ilova, ko'p tillilik (MVP faqat o'zbek tilida bo'ladi, lekin i18n'ga tayyor kod yoziladi).

## 3. Texnologiyalar

| Qism          | Texnologiya                                                           |
| ------------- | --------------------------------------------------------------------- |
| Backend       | NestJS (TypeScript), PostgreSQL, Prisma, Redis, Socket.IO             |
| Admin panel   | Next.js (App Router), TypeScript, Tailwind, shadcn/ui, TanStack Query |
| Mijoz ilovasi | Telegram Mini App: React + Vite + TypeScript, @telegram-apps/sdk      |
| Telegram bot  | grammY (backend ichida modul)                                         |
| PC Agent      | .NET 8, WPF (Windows 10/11), Windows Service + UI jarayon             |
| Infra         | Docker Compose (dev), GitHub Actions (CI)                             |
| To'lovlar     | Click (Merchant API), Payme (Merchant API)                            |

## 4. Monorepo tuzilmasi

```
clubpass/
├── apps/
│   ├── api/            # NestJS backend
│   ├── admin/          # Next.js admin panel
│   ├── miniapp/        # Telegram Mini App
│   └── agent/          # .NET 8 Windows agent (alohida solution)
├── packages/
│   ├── shared/         # umumiy TS tiplar, zod sxemalar, WS event nomlari
│   └── config/         # eslint, tsconfig
├── docker-compose.yml  # postgres, redis
├── CLAUDE.md
└── PLAN.md
```

Paket menejeri: pnpm workspaces + Turborepo.

## 5. Ma'lumotlar modeli (asosiy)

- **User** — id, telegramId (unique), phone, firstName, createdAt
- **Wallet** — id, userId (1:1), balance (BigInt, tiyinda), updatedAt
- **LedgerEntry** — id, walletId, amount (+/−), type (TOPUP | SESSION_CHARGE | ORDER_CHARGE | REFUND | MANUAL), refId, balanceAfter, createdAt — balans faqat ledger orqali o'zgaradi
- **Payment** — id, userId, provider (CLICK | PAYME | CASH), amount, status, externalId, createdAt
- **Club** — id, name, address, ownerId, timezone
- **Zone** — id, clubId, name (Standart, VIP, PS5)
- **Tariff** — id, zoneId, pricePerHour, nightPackage (ixtiyoriy), activeFrom/To soatlari
- **Pc** — id, clubId, zoneId, number, agentKey (hash), status (OFFLINE | IDLE | IN_USE | MAINTENANCE), lastSeenAt
- **Session** — id, pcId, userId (naqd sessiyada null), tariffId, payMode (WALLET | CASH), openedByStaffId (naqdda), prepaidMinutes (ixtiyoriy), shiftId (naqdda), startedAt, endedAt, totalCharged, status (ACTIVE | ENDED | FORCE_ENDED), endReason
- **Game** — id, clubId, name, exePath, args, iconUrl, sortOrder, active (launcher'da ko'rinadigan o'yin/dasturlar; zonaga bog'lash ixtiyoriy)
- **MenuCategory / MenuItem** — clubId, name, price (tiyin), photoUrl, active, sortOrder
- **Order** — id, clubId, pcId, sessionId, userId (ixtiyoriy), status (NEW | ACCEPTED | DELIVERED | CANCELLED), payMethod (WALLET | CASH), total, paidAt, shiftId; **OrderItem** — orderId, menuItemId, name, price, qty (narx buyurtma paytida nusxalanadi)
- **CashShift** — id, clubId, openedById, openedAt, openingCash, closedById, closedAt, expectedCash, countedCash, difference — smena davomidagi barcha naqd tushumlar (naqd sessiyalar, naqd buyurtmalar, kassir balans to'ldirishlari) shu smenaga bog'lanadi
- **Staff** — id, clubId, userId, role (OWNER | ADMIN | CASHIER)

Pul har doim butun son (tiyin) sifatida saqlanadi, float ishlatilmaydi.

## 6. Asosiy oqim: QR orqali kirish

1. Agent serverga WebSocket orqali ulanadi (agentKey bilan autentifikatsiya).
2. Server agentga bir martalik token beradi (30 soniya amal qiladi, Redis'da saqlanadi). Agent uni QR qilib ko'rsatadi: `https://t.me/<bot>/app?startapp=pc_<token>`
3. Mijoz skaner qiladi → Mini App ochiladi → initData server tomonida tekshiriladi.
4. Mini App PC ma'lumotini ko'rsatadi: klub, PC raqami, zona, soatlik narx, mijoz balansi → "Boshlash" tugmasi.
5. Server tekshiradi: token haqiqiy, PC IDLE, balans ≥ minimal summa (masalan 15 daqiqalik narx). Shundan keyin Session yaratiladi.
6. Server agentga `session.start` yuboradi → agent ekranni ochadi.
7. Token darhol bekor qilinadi, agent yangi token oladi.

## 7. Billing qoidalari

- Hisob serverda yuritiladi, agentga ishonilmaydi.
- Har 1 daqiqada (BullMQ yoki cron worker) faol sessiyalar uchun yechim: pricePerHour / 60, tiyinga yaxlitlab. Har bir yechim alohida LedgerEntry va tranzaksiya ichida bajariladi (`SELECT ... FOR UPDATE`).
- Balans 5 daqiqaga yetadigan miqdorga tushsa, agentga va Telegram'ga ogohlantirish yuboriladi.
- Balans tugasa, `session.end` (reason: NO_BALANCE) yuboriladi va agent ekranni qulflaydi.
- Mijoz Mini App'dan yoki agent ekranidagi tugma bilan sessiyani tugatadi.
- Offline holat: server har daqiqada agentga imzolangan `paidUntil` vaqtini yuboradi. Aloqa uzilsa, agent paidUntilgacha ishlaydi, keyin qulflanadi. Qayta ulanganda server hisobni tiklaydi.

## 8. Agent (Windows) talablari

- 2 jarayon: ClubPass.Service (Windows Service, SYSTEM, server bilan aloqa, watchdog) + ClubPass.Shell (to'liq ekranli WPF, foydalanuvchi sessiyasida).
- Qulflangan rejimda: to'liq ekran, eng ustda, Alt+Tab, Win, Ctrl+Esc, Alt+F4 bloklangan (low-level keyboard hook). Ctrl+Alt+Del bloklanmaydi, uning o'rniga Task Manager registry policy orqali o'chiriladi.
- Shell yopilsa, Service uni darhol qayta ishga tushiradi.
- Ochiq rejimda: oddiy Windows ish stoli o'rniga ClubPass o'yin ish stoli (launcher) — mijoz akkaunti uchun Windows shell (explorer) o'rnini Shell egallaydi; faqat katalogdagi o'yin/dasturlar ochiladi.
- O'ng burchakda doimiy panel (yopilmaydi): foydalanilgan daqiqa, hisobdagi summa (hamyon balansi yoki naqd sessiyada to'lanadigan summa), "Buyurtma" (menyu, hamyon/naqd tanlovi), "Chiqish" (sessiyani yopadi, hisob avtomatik yopiladi).
- Sessiya tugagach, ochiq o'yin jarayonlari yopiladi (ruxsat etilgan ro'yxat asosida).
- Admin uchun texnik rejim: PIN kod bilan chiqish.
- Konfiguratsiya: serverUrl, agentKey. Agent birinchi marta admin paneldagi bir martalik kod bilan ro'yxatdan o'tadi.

## 9. WebSocket hodisalari (packages/shared'da)

- Server → Agent: `agent.ready`, `agent.config`, `qr.token`, `session.start`, `session.tick` (paidUntil, balance), `session.warning`, `session.end`, `pc.lock`, `pc.unlock`, `pc.reboot`, `catalog.updated` (o'yinlar/menyu), `order.updated`
- Agent → Server: `agent.hello`, `agent.heartbeat` (har 15 s), `session.endRequest`, `catalog.get`, `order.create`
- Server → Admin: `pc.status`, `session.updated`, `order.updated`

## 10. Xavfsizlik

- Telegram initData har so'rovda HMAC bilan tekshiriladi.
- Agent kaliti DB'da faqat hash ko'rinishida saqlanadi.
- QR token bir martalik va qisqa muddatli. PC'ga bog'langan bo'ladi.
- Click/Payme callback'larida imzo tekshiriladi va idempotentlik ta'minlanadi (externalId unique).
- Admin panel: JWT + rol asosida ruxsat (OWNER/ADMIN/CASHIER), har bir so'rov clubId bo'yicha cheklanadi.
- Rate limiting: auth va to'lov endpointlarida.
- Balans o'zgarishlari faqat tranzaksiya ichida va ledger orqali bajariladi.

## 11. Bosqichlar

### Bosqich 0 — Skelet (1–2 kun)

- pnpm + Turborepo monorepo, docker-compose.yml (Postgres 16, Redis 7).
- apps/api NestJS skeleti, Prisma ulangan, /health endpoint.
- packages/shared va lint/format/tsconfig.
- CLAUDE.md yaratish (quyidagi 12-bo'lim).
- GitHub Actions: lint + typecheck + test.

**Tayyor bo'lish mezonlari:** `pnpm dev` hammasini ishga tushiradi, `docker compose up` bazani ko'taradi, CI yashil.

### Bosqich 1 — Backend yadrosi (4–6 kun)

- Prisma sxemasi (5-bo'lim) va migratsiyalar, seed (1 klub, 2 zona, 5 PC, tariflar).
- Modullar: auth (Telegram initData + admin JWT), users, wallet (ledger), clubs, zones, tariffs, pcs.
- Wallet servisi: credit(), debit() faqat tranzaksiya ichida. Concurrency uchun unit test.

**Tayyor bo'lish mezonlari:** Ledger testlari bir vaqtdagi 100 ta debit'da ham balansni to'g'ri saqlaydi. Swagger hujjat ochiladi.

### Bosqich 2 — Sessiya va billing (4–5 kun)

- WebSocket gateway: /agent va /admin namespace'lari.
- QR token generatsiyasi (Redis TTL), POST /sessions/start (token bilan), POST /sessions/:id/end.
- Billing worker (BullMQ, har daqiqa), ogohlantirish va avtomatik tugatish.
- Offline uchun imzolangan paidUntil.
- Agentni Node.js'dagi soxta agent (scripts/fake-agent.ts) bilan sinash.

**Tayyor bo'lish mezonlari:** Soxta agent bilan to'liq sikl ishlaydi: QR → start → daqiqalik yechim → balans tugashi → avtomatik qulflanish. Bu e2e test bilan tasdiqlanadi.

### Bosqich 3 — Telegram Mini App + bot (4–5 kun)

- Bot: /start va Mini App tugmasi, ogohlantirish xabarlari.
- Mini App sahifalari: Bosh sahifa (balans, faol sessiya va taymer), QR'dan ochilgan "Sessiyani boshlash" sahifasi, Hamyon (to'ldirish, tarix), Sessiyalar tarixi.
- startapp=pc_<token> parametrini qayta ishlash.
- Telegram tema ranglariga moslashish.

**Tayyor bo'lish mezonlari:** Haqiqiy Telegram'da (test bot + ngrok) soxta agent bilan to'liq oqim ishlaydi.

### Bosqich 4 — Windows Agent (7–10 kun, eng qiyin qism)

- .NET 8 solution: ClubPass.Service, ClubPass.Shell, ClubPass.Core (WS klient, konfiguratsiya, IPC — named pipes).
- Qulflash ekrani: QR (QRCoder kutubxonasi), PC raqami, klub nomi, ulanish holati.
- Klaviatura hook'lari, Task Manager'ni o'chirish, watchdog.
- Ochiq rejimdagi overlay oyna.
- Offline paidUntil mantiqi.
- Ro'yxatdan o'tish (admin paneldan olingan kod bilan).
- Installer (WiX yoki Inno Setup).
- O'yin ish stoli (launcher): mijoz akkauntida explorer o'rniga Shell; katalogdagi o'yinlar plitkalari, ishga tushirish.
- O'ng burchak paneli: foydalanilgan daqiqa, summa/balans, "Buyurtma" (menyu, hamyon/naqd), "Chiqish".
- Naqd sessiya (admin ochgan): to'langan vaqt bo'lsa — tugaganda qulf; bo'lmasa — "Chiqish"da yopiladi, summa adminga.

**Tayyor bo'lish mezonlari:** Virtual mashinada (Windows 11) shell oddiy usullar bilan chetlab o'tilmaydi (Alt+Tab, Win, Alt+F4, jarayonni o'ldirish). Internet uzilganda paidUntil bo'yicha qulflanadi. Mijoz faqat katalogdagi o'yinlarni ocha oladi, buyurtma admin'ga yetib boradi.

### Bosqich 5 — Admin panel (5–7 kun)

- Kirish (login + parol, keyin Telegram login).
- Klub zali: PC'lar kartochkalari real vaqtda (holat, kim o'tiribdi, qancha vaqt).
- PC amallari: qulflash, ochish, sessiyani majburan tugatish, texnik rejim.
- Tariflar va zonalar CRUD.
- Kassir: mijozni telefon yoki ID orqali topish va naqd pulda balans to'ldirish (CASH payment).
- Hisobotlar: kunlik daromad, PC bandligi (%), top mijozlar.
- Agent ro'yxatdan o'tkazish kodi generatsiyasi.
- PC'ni naqd sessiyaga ochish (ixtiyoriy oldindan to'langan vaqt), tugaganda to'lanadigan summa.
- O'yinlar katalogi CRUD (nom, exe yo'li, ikonka, tartib).
- Menyu: kategoriyalar va mahsulotlar CRUD (narx, rasm, faol/nofaol).
- Buyurtmalar: real vaqtda yangi buyurtma xabari, qabul qilish / yetkazildi / bekor qilish (hamyondan yechilgan bo'lsa qaytariladi), naqdni "to'landi" deb belgilash.
- Kassa smenasi: ochish (boshlang'ich naqd), yopish — kutilgan naqd (naqd sessiyalar + naqd buyurtmalar + kassir to'ldirishlari) va sanalgan naqd, farq; smena hisoboti.

**Tayyor bo'lish mezonlari:** Klub egasi faqat panel orqali klubni to'liq sozlay oladi va boshqaradi. Smena yopilganda kassa jami ledger/sessiya/buyurtma yozuvlariga to'liq mos keladi.

**Holat (2026-12-02):** `apps/admin` tayyor; mezonlar dev'da soxta agent bilan tekshirildi (smena → naqd to'ldirish → naqd sessiya → buyurtma → smena yopish, farq 0). Telegram login keyingi bosqichlarga qoldirildi.

### Bosqich 6 — To'lovlar (4–6 kun)

- Click Merchant API (prepare/complete), Payme Merchant API (JSON-RPC: CheckPerformTransaction, CreateTransaction, PerformTransaction, CancelTransaction, CheckTransaction, GetStatement).
- Sandbox muhitida test, idempotentlik, imzo tekshiruvi.
- Mini App'da summa tanlash → provayder sahifasiga yo'naltirish → qaytish.

**Tayyor bo'lish mezonlari:** Ikkala provayderning sandbox testlari o'tadi, takroriy callback balansni ikki marta oshirmaydi.

**Holat (2026-12-02):** Click va Payme protokollari, Mini App to'ldirish ekrani tayyor; protokol holatlari (imzo/kalit, summa, takroriy callback, 12 soat muddati, bajarilgandan keyin bekor) e2e testlarda va dev'da qo'lda yuborilgan callback'lar bilan tekshirildi. Haqiqiy sandbox sinovi — merchant kalitlari va tunnel kerak (tekshirilmagan).

### Bosqich 7 — Pilot (2 hafta)

- 1–2 haqiqiy klubga o'rnatish, Sentry (xatolar), oddiy monitoring.
- Klub egalari va mijozlardan fikr yig'ish, kritik xatolarni tuzatish.

## 12. CLAUDE.md uchun asosiy qoidalar

Qarang: [CLAUDE.md](CLAUDE.md).

## 13. Claude Code'ga beriladigan prompt shabloni

> PLAN.md'dagi Bosqich N'ni bajar. Ishni tugatgach "Tayyor bo'lish mezonlari"ni tekshir va natijani qisqa hisobot qilib ber. Keyingi bosqichga o'tma.

## 14. Qabul qilingan qarorlar (2026-11-29)

1. **Daromad modeli — to'lovlardan foiz.** Har bir sessiya yechimidan ClubPass komissiyasi olinadi. `Club.commissionBps` (bazis punkt, 100 = 1%) saqlanadi, qiymat shartnoma bo'yicha belgilanadi. Komissiya ham butun tiyinda hisoblanadi.
2. **Billing — daqiqa boshida, yuqoriga yaxlitlab.** Har daqiqa boshida `ceil(pricePerHour / 60)` tiyin yechiladi (birinchi daqiqa sessiya startida). Boshlash uchun minimal balans — 15 daqiqalik narx.
3. **Hamyon — umumiy, barcha hamkor klublarda ishlaydi.** Pul ClubPass hisobida turadi. Har bir `SESSION_CHARGE` ledger yozuvida `clubId` saqlanadi, shu asosida klubga davriy to'lov (settlement) hisoblanadi: klub ulushi = yechim − komissiya. Yuridik va soliq tomoni (to'lov agenti maqomi) pilotdan oldin alohida tekshiriladi.
4. **Telefon — Telegram contact orqali.** Mini App'da Telegram'ning "raqamni ulashish" funksiyasi ishlatiladi, SMS kerak emas. Birinchi marta balans to'ldirishdan oldin majburiy. Kassir mijozni shu raqam bo'yicha topadi.

## 15. Qo'shimcha qarorlar (2026-12-01)

1. **O'yin ish stoli MVP'ga kiradi.** Ochiq rejimda mijoz oddiy Windows ish stolini emas, ClubPass launcher'ini ko'radi (faqat katalogdagi o'yinlar). Qulf rejimida — PC raqami va QR.
2. **Ochish usuliga qarab to'lov.** QR orqali ochilgan sessiya — mijoz hamyonidan daqiqalik yechim. Admin ochgan sessiya — naqd: summa tarif bo'yicha (xuddi shu daqiqalik qoida) hisoblanadi va joriy kassa smenasiga yoziladi; smena yopilganda jami chiqadi.
3. **Buyurtma to'lovi — mijoz tanlaydi:** hamyondan (darhol `ORDER_CHARGE`, bekor qilinsa `REFUND`) yoki joyida naqd (admin "to'landi" deb belgilaydi, smenaga yoziladi).
4. **Bar/POS MVP'ga kiradi** (menyu + buyurtmalar), ombor hisobi esa keyinroq.
5. **Sessiyani yopish:** mijoz mobil ilovadan yoki kompyuterdagi "Chiqish"dan yopadi — hisob avtomatik yopiladi.
