-- CreateEnum
CREATE TYPE "ChatSender" AS ENUM ('CUSTOMER', 'STAFF');

-- CreateTable
CREATE TABLE "ChatThread" (
    "id" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "userId" UUID,
    "pcId" UUID,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "staffUnread" INTEGER NOT NULL DEFAULT 0,
    "customerUnread" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "threadId" UUID NOT NULL,
    "sender" "ChatSender" NOT NULL,
    "staffId" UUID,
    "pcId" UUID,
    "body" TEXT NOT NULL,
    "isCall" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatThread_clubId_lastMessageAt_idx" ON "ChatThread"("clubId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatThread_clubId_userId_key" ON "ChatThread"("clubId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatThread_clubId_pcId_key" ON "ChatThread"("clubId", "pcId");

-- CreateIndex
CREATE INDEX "ChatMessage_threadId_createdAt_idx" ON "ChatMessage"("threadId", "createdAt");

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_pcId_fkey" FOREIGN KEY ("pcId") REFERENCES "Pc"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
