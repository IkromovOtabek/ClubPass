-- CreateEnum
CREATE TYPE "LedgerAccount" AS ENUM ('MAIN', 'BONUS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerType" ADD VALUE 'CASHBACK';
ALTER TYPE "LedgerType" ADD VALUE 'PROMO_BONUS';
ALTER TYPE "LedgerType" ADD VALUE 'BIRTHDAY_BONUS';

-- AlterTable
ALTER TABLE "Club" ADD COLUMN     "birthdayBonus" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "cashbackBps" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LedgerEntry" ADD COLUMN     "account" "LedgerAccount" NOT NULL DEFAULT 'MAIN';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "birthDate" DATE;

-- AlterTable
ALTER TABLE "Wallet" ADD COLUMN     "bonusBalance" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PromoCode" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromoCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromoRedemption" (
    "id" UUID NOT NULL,
    "promoId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromoRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PromoCode_code_key" ON "PromoCode"("code");

-- CreateIndex
CREATE INDEX "PromoCode_clubId_createdAt_idx" ON "PromoCode"("clubId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PromoRedemption_promoId_userId_key" ON "PromoRedemption"("promoId", "userId");

-- AddForeignKey
ALTER TABLE "PromoCode" ADD CONSTRAINT "PromoCode_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromoRedemption" ADD CONSTRAINT "PromoRedemption_promoId_fkey" FOREIGN KEY ("promoId") REFERENCES "PromoCode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromoRedemption" ADD CONSTRAINT "PromoRedemption_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bonus balans manfiy bo'lmaydi (asosiy balans kabi)
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_bonusBalance_nonnegative" CHECK ("bonusBalance" >= 0);
ALTER TABLE "PromoCode" ADD CONSTRAINT "PromoCode_amount_positive" CHECK ("amount" > 0);
