-- Mobil ilova: Google bilan kirish va mijoz tokenlari versiyasi
ALTER TABLE "User" ADD COLUMN "googleId" TEXT,
ADD COLUMN "email" TEXT,
ADD COLUMN "customerAuthVersion" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
