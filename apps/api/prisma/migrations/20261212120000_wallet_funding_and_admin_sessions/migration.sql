ALTER TABLE "User" ADD COLUMN "adminAuthVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Club" ADD COLUMN "walletFundingBalance" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Club" ADD CONSTRAINT "Club_walletFundingBalance_check" CHECK ("walletFundingBalance" >= 0);
ALTER TABLE "LedgerEntry" ADD COLUMN "commissionTiyin" BIGINT;
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_commissionTiyin_check"
  CHECK ("commissionTiyin" IS NULL OR ("type" = 'SESSION_CHARGE' AND "account" = 'MAIN' AND "amount" < 0 AND "commissionTiyin" BETWEEN 0 AND -"amount"));

CREATE TABLE "ClubCustomer" (
  "clubId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  CONSTRAINT "ClubCustomer_pkey" PRIMARY KEY ("clubId", "userId"),
  CONSTRAINT "ClubCustomer_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ClubCustomer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ClubCustomer_userId_idx" ON "ClubCustomer"("userId");

CREATE TABLE "ClubWalletDeposit" (
  "id" UUID NOT NULL,
  "clubId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "amount" BIGINT NOT NULL CHECK ("amount" > 0),
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClubWalletDeposit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClubWalletDeposit_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClubWalletDeposit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ClubWalletDeposit_clubId_createdAt_idx" ON "ClubWalletDeposit"("clubId", "createdAt");
CREATE TRIGGER "ClubWalletDeposit_immutable" BEFORE UPDATE OR DELETE ON "ClubWalletDeposit"
  FOR EACH ROW EXECUTE FUNCTION forbid_row_change();

CREATE INDEX "Payment_shiftId_idx" ON "Payment"("shiftId");
CREATE INDEX "Payment_clubId_createdAt_idx" ON "Payment"("clubId", "createdAt");
CREATE INDEX "Order_shiftId_idx" ON "Order"("shiftId");
CREATE INDEX "Session_shiftId_idx" ON "Session"("shiftId");
