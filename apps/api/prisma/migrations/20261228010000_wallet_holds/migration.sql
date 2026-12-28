ALTER TYPE "LedgerType" ADD VALUE 'HOLD';
ALTER TYPE "ClubHosting" ADD VALUE 'GLAVNIY';

CREATE TYPE "WalletHoldStatus" AS ENUM ('PENDING', 'ACTIVE', 'SETTLED');

CREATE TABLE "WalletHold" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "walletId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "pcId" UUID NOT NULL,
    "status" "WalletHoldStatus" NOT NULL DEFAULT 'PENDING',
    "main" BIGINT NOT NULL,
    "bonus" BIGINT NOT NULL,
    "parts" INTEGER NOT NULL DEFAULT 1,
    "pricePerMinute" BIGINT NOT NULL,
    "state" JSONB,
    "forced" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    CONSTRAINT "WalletHold_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WalletHold_nonnegative" CHECK ("main" >= 0 AND "bonus" >= 0)
);
CREATE INDEX "WalletHold_clubId_status_idx" ON "WalletHold"("clubId", "status");
CREATE INDEX "WalletHold_userId_idx" ON "WalletHold"("userId");
-- Bitta mijozda bir vaqtda bitta ochiq ushlash (bitta faol sessiya kabi)
CREATE UNIQUE INDEX "WalletHold_one_open_per_user" ON "WalletHold"("userId") WHERE "status" <> 'SETTLED';
ALTER TABLE "WalletHold" ADD CONSTRAINT "WalletHold_clubId_fkey"
  FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WalletHold" ADD CONSTRAINT "WalletHold_walletId_fkey"
  FOREIGN KEY ("walletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
