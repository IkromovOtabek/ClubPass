-- Alohida migratsiya: enum'ga qo'shilgan qiymat o'sha tranzaksiyada ishlatilmaydi
UPDATE "Club" SET "hosting" = 'GLAVNIY' WHERE "glavniyLinkedAt" IS NOT NULL;
