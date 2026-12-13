-- Aqlli rozetka orqali PC'ni yoqish
ALTER TABLE "Pc" ADD COLUMN "plugDeviceId" TEXT, ADD COLUMN "plugSwitch" TEXT;

CREATE TABLE "PowerIntegration" (
  "id" UUID NOT NULL,
  "clubId" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "secretEnc" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PowerIntegration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PowerIntegration_clubId_fkey" FOREIGN KEY ("clubId")
    REFERENCES "Club" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PowerIntegration_clubId_key" ON "PowerIntegration" ("clubId");
-- Bitta rozetka bir klubda faqat bitta PC'ga
CREATE UNIQUE INDEX "Pc_clubId_plugDeviceId_key" ON "Pc" ("clubId", "plugDeviceId");
