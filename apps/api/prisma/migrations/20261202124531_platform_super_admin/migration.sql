-- CreateEnum
CREATE TYPE "ClubStatus" AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED');

-- AlterTable
ALTER TABLE "Club" ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "platformNote" TEXT,
ADD COLUMN     "status" "ClubStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "trialEndsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;
