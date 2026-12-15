-- Xodim (admin panel) yozgan buyurtma
ALTER TABLE "Order" ADD COLUMN "createdById" UUID;

-- Mini App «Buyurtmalarim»: mijoz buyurtmalari vaqt bo'yicha
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

ALTER TABLE "Order" ADD CONSTRAINT "Order_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
