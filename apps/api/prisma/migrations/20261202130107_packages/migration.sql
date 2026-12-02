-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "packageId" UUID,
ADD COLUMN     "packageName" TEXT,
ADD COLUMN     "packagePrice" BIGINT;

-- AlterTable
ALTER TABLE "Tariff" DROP COLUMN "nightPackagePrice";

-- CreateTable
CREATE TABLE "Package" (
    "id" UUID NOT NULL,
    "zoneId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price" BIGINT NOT NULL,
    "durationMin" INTEGER,
    "endsAtMin" INTEGER,
    "availableFromMin" INTEGER,
    "availableToMin" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Package_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "Package" ADD CONSTRAINT "Package_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "Zone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE SET NULL ON UPDATE CASCADE;

