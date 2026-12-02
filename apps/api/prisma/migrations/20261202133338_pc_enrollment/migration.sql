-- CreateEnum
CREATE TYPE "NetConnectionType" AS ENUM ('ETHERNET', 'WIFI', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('UNCLAIMED', 'PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "Pc" ADD COLUMN     "agentVersion" TEXT,
ADD COLUMN     "connectionType" "NetConnectionType",
ADD COLUMN     "hardware" JSONB,
ADD COLUMN     "hardwareAt" TIMESTAMP(3),
ADD COLUMN     "hardwareChangedAt" TIMESTAMP(3),
ADD COLUMN     "hostname" TEXT,
ADD COLUMN     "linkSpeedMbps" INTEGER,
ADD COLUMN     "localIp" TEXT,
ADD COLUMN     "publicIp" TEXT;

-- CreateTable
CREATE TABLE "PcEnrollToken" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenPrefix" TEXT NOT NULL,
    "createdById" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PcEnrollToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PcEnrollment" (
    "id" UUID NOT NULL,
    "clubId" UUID,
    "tokenId" UUID,
    "deviceId" UUID NOT NULL,
    "secretHash" TEXT NOT NULL,
    "status" "EnrollmentStatus" NOT NULL,
    "claimCode" TEXT,
    "claimExpiresAt" TIMESTAMP(3),
    "hostname" TEXT NOT NULL,
    "macAddress" TEXT,
    "localIp" TEXT,
    "publicIp" TEXT,
    "connectionType" "NetConnectionType" NOT NULL DEFAULT 'UNKNOWN',
    "linkSpeedMbps" INTEGER,
    "agentVersion" TEXT,
    "hardware" JSONB,
    "pcId" UUID,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PcEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LanDevice" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "mac" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "hostname" TEXT,
    "seenByPcId" UUID,
    "scanId" UUID,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LanDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PcEnrollToken_tokenHash_key" ON "PcEnrollToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PcEnrollToken_clubId_idx" ON "PcEnrollToken"("clubId");

-- CreateIndex
CREATE UNIQUE INDEX "PcEnrollment_deviceId_key" ON "PcEnrollment"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "PcEnrollment_claimCode_key" ON "PcEnrollment"("claimCode");

-- CreateIndex
CREATE INDEX "PcEnrollment_clubId_status_idx" ON "PcEnrollment"("clubId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LanDevice_clubId_mac_key" ON "LanDevice"("clubId", "mac");

-- AddForeignKey
ALTER TABLE "PcEnrollToken" ADD CONSTRAINT "PcEnrollToken_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PcEnrollment" ADD CONSTRAINT "PcEnrollment_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PcEnrollment" ADD CONSTRAINT "PcEnrollment_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "PcEnrollToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LanDevice" ADD CONSTRAINT "LanDevice_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;
