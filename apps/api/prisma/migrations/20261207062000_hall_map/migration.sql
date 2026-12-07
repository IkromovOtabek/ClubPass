-- AlterTable
ALTER TABLE "Pc" ADD COLUMN     "mapX" INTEGER,
ADD COLUMN     "mapY" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Pc_clubId_mapX_mapY_key" ON "Pc"("clubId", "mapX", "mapY");
