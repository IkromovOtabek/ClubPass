ALTER TABLE "Session" ADD COLUMN "cashPrepaidMinutesLeft" INTEGER;
ALTER TABLE "Session" ADD CONSTRAINT "Session_cashPrepaidMinutesLeft_valid"
  CHECK ("cashPrepaidMinutesLeft" IS NULL OR ("payMode" = 'CASH' AND "cashPrepaidMinutesLeft" >= 0));
