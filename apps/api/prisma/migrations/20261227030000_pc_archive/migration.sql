-- Tarixi (sessiya, buyurtma, bron) bor kompyuter o'chirilmaydi — arxivlanadi
ALTER TABLE "Pc" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- Manfiy raqam — glavniyda o'chirilgan, bulutda tarixi qolgan kompyuter (eski belgi)
UPDATE "Pc" SET "archivedAt" = CURRENT_TIMESTAMP WHERE "number" < 0;

-- Raqam faqat arxivlanmagan kompyuterlar orasida yagona: arxivdagining raqami yangisiga beriladi
DROP INDEX "Pc_clubId_number_key";
CREATE UNIQUE INDEX "Pc_clubId_number_key" ON "Pc"("clubId", "number") WHERE "archivedAt" IS NULL;
