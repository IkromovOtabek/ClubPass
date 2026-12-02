-- AlterEnum
ALTER TYPE "LedgerType" ADD VALUE 'TOPUP_REVERSAL';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "cancelReason" INTEGER,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "performedAt" TIMESTAMP(3),
ADD COLUMN     "providerState" INTEGER,
ADD COLUMN     "providerTime" BIGINT,
ADD COLUMN     "seq" SERIAL NOT NULL,
ADD COLUMN     "txCreatedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_seq_key" ON "Payment"("seq");

-- CreateIndex
CREATE INDEX "Payment_provider_providerTime_idx" ON "Payment"("provider", "providerTime");


-- Qo'lda: Payme holati faqat ruxsat etilgan qiymatlar
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_providerState_valid"
  CHECK ("providerState" IS NULL OR "providerState" IN (1, 2, -1, -2));
