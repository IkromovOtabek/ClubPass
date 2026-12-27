-- Klub qayerda ishlaydi: ONLINE — bulut, OFFLINE — klub ichidagi lokal server (super admin tanlaydi)
CREATE TYPE "ClubHosting" AS ENUM ('ONLINE', 'OFFLINE');
ALTER TABLE "Club" ADD COLUMN "hosting" "ClubHosting" NOT NULL DEFAULT 'ONLINE',
ADD COLUMN "localServerId" TEXT,
ADD COLUMN "licenseExpiresAt" TIMESTAMP(3);
