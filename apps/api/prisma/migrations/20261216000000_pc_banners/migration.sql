-- Mijoz kompyuteri ekranidagi bannerlar (karusel)
CREATE TYPE "BannerKind" AS ENUM ('GAME', 'PROMO');

ALTER TABLE "Club" ADD COLUMN "bannerIntervalSec" INTEGER NOT NULL DEFAULT 8;

CREATE TABLE "PcBanner" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "kind" "BannerKind" NOT NULL,
    "gameId" UUID,
    "title" TEXT,
    "body" TEXT,
    "buttonText" TEXT,
    "imageUrl" TEXT,
    "onLauncher" BOOLEAN NOT NULL DEFAULT true,
    "onLock" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PcBanner_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PcBanner_clubId_sortOrder_idx" ON "PcBanner"("clubId", "sortOrder");

ALTER TABLE "PcBanner" ADD CONSTRAINT "PcBanner_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PcBanner" ADD CONSTRAINT "PcBanner_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE SET NULL ON UPDATE CASCADE;
