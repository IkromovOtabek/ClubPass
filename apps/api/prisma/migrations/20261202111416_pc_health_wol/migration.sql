-- AlterTable
ALTER TABLE "Pc" ADD COLUMN     "health" JSONB,
ADD COLUMN     "healthAt" TIMESTAMP(3),
ADD COLUMN     "macAddress" TEXT;
