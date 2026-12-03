-- CreateTable
CREATE TABLE "ClubNews" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "imageUrl" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClubNews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClubNews_clubId_publishedAt_idx" ON "ClubNews"("clubId", "publishedAt");

-- AddForeignKey
ALTER TABLE "ClubNews" ADD CONSTRAINT "ClubNews_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
