-- Bepul (cheksiz) sessiya: tarifsiz ham ochilishi mumkin
ALTER TABLE "Session" ADD COLUMN "isFree" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Session" ALTER COLUMN "tariffId" DROP NOT NULL;
