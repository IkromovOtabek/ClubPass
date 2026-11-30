/*
  Warnings:

  - Added the required column `paidUntil` to the `Session` table without a default value. This is not possible if the table is not empty.
  - Added the required column `pricePerMinute` to the `Session` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "chargedMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "paidUntil" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "pricePerMinute" BIGINT NOT NULL,
ADD COLUMN     "warnedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Session_status_paidUntil_idx" ON "Session"("status", "paidUntil");
