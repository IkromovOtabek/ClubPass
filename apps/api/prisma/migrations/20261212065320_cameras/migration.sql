-- CreateTable
CREATE TABLE "Camera" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 554,
    "brand" TEXT NOT NULL DEFAULT 'OTHER',
    "path" TEXT,
    "channel" INTEGER NOT NULL DEFAULT 1,
    "username" TEXT,
    "passwordEnc" TEXT,
    "relayPcId" UUID,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "codec" TEXT,
    "lastState" TEXT,
    "lastError" TEXT,
    "lastOkAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Camera_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Camera_clubId_idx" ON "Camera"("clubId");

-- AddForeignKey
ALTER TABLE "Camera" ADD CONSTRAINT "Camera_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Camera" ADD CONSTRAINT "Camera_relayPcId_fkey" FOREIGN KEY ("relayPcId") REFERENCES "Pc"("id") ON DELETE SET NULL ON UPDATE CASCADE;
