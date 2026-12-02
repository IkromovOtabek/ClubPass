-- AlterTable
ALTER TABLE "Game" ADD COLUMN     "groupName" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "prepaidAmount" BIGINT;

-- Oldindan to'langan summa musbat bo'lishi kerak
ALTER TABLE "Session" ADD CONSTRAINT "Session_prepaidAmount_positive" CHECK ("prepaidAmount" IS NULL OR "prepaidAmount" > 0);
