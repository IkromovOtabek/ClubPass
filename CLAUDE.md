# ClubPass — Claude Code qoidalari

Reja va bosqichlar: [PLAN.md](PLAN.md). Bosqichni "Tayyor bo'lish mezonlari" bajarilmaguncha yopma.

## Buyruqlar

- `pnpm install` — bog'liqliklar
- `pnpm db:up` / `pnpm db:down` — Postgres (5441) va Redis (6381) Docker'da
- `pnpm dev` — barcha ilovalar (api: http://localhost:4000)
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
- Prisma: `pnpm --filter @clubpass/api prisma:migrate`, `prisma:generate`, `db:seed` (klub egasi: `.env`'dagi `SEED_OWNER_LOGIN`/`SEED_OWNER_PASSWORD`)
- Swagger: http://localhost:4000/docs
- Testlar alohida `clubpass_test` bazada ishlaydi (vitest globalSetup o'zi yaratadi va tozalaydi), Postgres ishlab turishi kerak.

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
