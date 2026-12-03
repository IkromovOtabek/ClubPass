-- CreateEnum
CREATE TYPE "AccessCodeKind" AS ENUM ('WALLET', 'CASH');

-- CreateTable
CREATE TABLE "AccessCode" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "kind" "AccessCodeKind" NOT NULL,
    "userId" UUID,
    "prepaidMinutes" INTEGER,
    "prepaidAmount" BIGINT,
    "packageId" UUID,
    "shiftId" UUID,
    "createdById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "pcId" UUID,
    "sessionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccessCode_clubId_codeHash_idx" ON "AccessCode"("clubId", "codeHash");

-- CreateIndex
CREATE INDEX "AccessCode_shiftId_idx" ON "AccessCode"("shiftId");
