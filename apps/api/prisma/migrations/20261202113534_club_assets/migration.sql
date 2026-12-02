-- CreateTable
CREATE TABLE "ClubAsset" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClubAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClubAsset_clubId_idx" ON "ClubAsset"("clubId");

-- AddForeignKey
ALTER TABLE "ClubAsset" ADD CONSTRAINT "ClubAsset_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
