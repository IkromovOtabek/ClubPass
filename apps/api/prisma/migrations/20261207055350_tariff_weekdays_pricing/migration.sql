-- AlterTable
ALTER TABLE "Club" ADD COLUMN     "cashRounding" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "discountTiers" JSONB;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "discountPct" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Tariff" ADD COLUMN     "weekdays" INTEGER;
