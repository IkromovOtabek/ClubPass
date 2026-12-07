-- CreateTable
CREATE TABLE "BlockedApp" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "exe" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppUsageDaily" (
    "clubId" UUID NOT NULL,
    "pcId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "exe" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AppUsageDaily_pkey" PRIMARY KEY ("pcId","day","exe")
);

-- CreateIndex
CREATE UNIQUE INDEX "BlockedApp_clubId_exe_key" ON "BlockedApp"("clubId", "exe");

-- CreateIndex
CREATE INDEX "AppUsageDaily_clubId_day_idx" ON "AppUsageDaily"("clubId", "day");

-- AddForeignKey
ALTER TABLE "BlockedApp" ADD CONSTRAINT "BlockedApp_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppUsageDaily" ADD CONSTRAINT "AppUsageDaily_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppUsageDaily" ADD CONSTRAINT "AppUsageDaily_pcId_fkey" FOREIGN KEY ("pcId") REFERENCES "Pc"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
