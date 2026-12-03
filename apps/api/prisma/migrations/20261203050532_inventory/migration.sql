-- CreateEnum
CREATE TYPE "StockReason" AS ENUM ('RECEIPT', 'ADJUST', 'ORDER', 'CANCEL');

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "lowStockAt" INTEGER,
ADD COLUMN     "stock" INTEGER;

-- CreateTable
CREATE TABLE "ComboComponent" (
    "id" UUID NOT NULL,
    "comboId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "ComboComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "menuItemId" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "StockReason" NOT NULL,
    "stockAfter" INTEGER NOT NULL,
    "refId" TEXT,
    "userId" UUID,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComboComponent_comboId_itemId_key" ON "ComboComponent"("comboId", "itemId");

-- CreateIndex
CREATE INDEX "StockMovement_clubId_createdAt_idx" ON "StockMovement"("clubId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_menuItemId_createdAt_idx" ON "StockMovement"("menuItemId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_refId_idx" ON "StockMovement"("refId");

-- AddForeignKey
ALTER TABLE "ComboComponent" ADD CONSTRAINT "ComboComponent_comboId_fkey" FOREIGN KEY ("comboId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComboComponent" ADD CONSTRAINT "ComboComponent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "MenuItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Qoldiq manfiy bo'lmaydi; combo tarkibi soni musbat
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_stock_nonnegative" CHECK ("stock" IS NULL OR "stock" >= 0);
ALTER TABLE "ComboComponent" ADD CONSTRAINT "ComboComponent_qty_positive" CHECK ("qty" > 0);
