-- Mobil katalog: klub joylashuvi, ish vaqti, qulayliklar
ALTER TABLE "Club" ADD COLUMN "isListed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION,
ADD COLUMN "city" TEXT,
ADD COLUMN "description" TEXT,
ADD COLUMN "openMin" INTEGER,
ADD COLUMN "closeMin" INTEGER,
ADD COLUMN "amenities" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "Club" ADD CONSTRAINT "Club_coords_check" CHECK (
  ("latitude" IS NULL AND "longitude" IS NULL)
  OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
ALTER TABLE "Club" ADD CONSTRAINT "Club_hours_check" CHECK (
  ("openMin" IS NULL AND "closeMin" IS NULL)
  OR ("openMin" BETWEEN 0 AND 1439 AND "closeMin" BETWEEN 0 AND 1439)
);
-- Katalog qidiruvi koordinata oralig'i bo'yicha
CREATE INDEX "Club_listed_geo_idx" ON "Club" ("latitude", "longitude") WHERE "isListed";
