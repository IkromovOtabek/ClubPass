CREATE TYPE "SessionCashActionKind" AS ENUM ('ADD_TIME', 'PENALTY');

CREATE TABLE "SessionCashAction" (
  "requestId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "kind" "SessionCashActionKind" NOT NULL,
  "minutes" INTEGER,
  "amount" BIGINT,
  "reason" TEXT,
  CONSTRAINT "SessionCashAction_pkey" PRIMARY KEY ("requestId"),
  CONSTRAINT "SessionCashAction_sessionId_fkey" FOREIGN KEY ("sessionId")
    REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SessionCashAction_sessionId_idx" ON "SessionCashAction" ("sessionId");
