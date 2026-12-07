-- CreateTable
CREATE TABLE "AuditLog" (
    "seq" BIGSERIAL NOT NULL,
    "clubId" UUID,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "data" JSONB,
    "reason" TEXT,
    "ip" TEXT,
    "suspicious" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("seq")
);

-- CreateIndex
CREATE INDEX "AuditLog_clubId_seq_idx" ON "AuditLog"("clubId", "seq");

-- CreateIndex
CREATE INDEX "AuditLog_clubId_actorId_seq_idx" ON "AuditLog"("clubId", "actorId", "seq");

-- CreateIndex
CREATE INDEX "AuditLog_clubId_suspicious_seq_idx" ON "AuditLog"("clubId", "suspicious", "seq");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Faqat qo'shish mumkin: audit jurnali va hamyon ledger'i o'zgartirilmaydi va o'chirilmaydi.
-- Xato yozuv teskari yozuv bilan tuzatiladi. (TRUNCATE — faqat testlar tozalashi uchun.)
CREATE OR REPLACE FUNCTION forbid_row_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% jadvali faqat qo''shish uchun (%)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION forbid_row_change();

CREATE TRIGGER "LedgerEntry_append_only"
  BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION forbid_row_change();
