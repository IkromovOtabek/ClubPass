ALTER TABLE "Club" ADD COLUMN "glavniyLinkedAt" TIMESTAMP(3);

CREATE TABLE "GlavniyLink" (
    "clubId" UUID NOT NULL,
    "secretHash" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "computerName" TEXT,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncAt" TIMESTAMP(3),
    "lastBatch" INTEGER NOT NULL DEFAULT 0,
    "userIds" UUID[],
    CONSTRAINT "GlavniyLink_pkey" PRIMARY KEY ("clubId")
);
CREATE UNIQUE INDEX "GlavniyLink_secretHash_key" ON "GlavniyLink"("secretHash");
ALTER TABLE "GlavniyLink" ADD CONSTRAINT "GlavniyLink_clubId_fkey"
  FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CloudLink" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "url" TEXT NOT NULL,
    "clubId" UUID NOT NULL,
    "secret" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastBatch" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "revokedAt" TIMESTAMP(3),
    "pendingAssets" JSONB NOT NULL DEFAULT '[]',
    CONSTRAINT "CloudLink_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CloudLink_single" CHECK ("id" = 1)
);

CREATE TABLE "SyncOutbox" (
    "table" TEXT NOT NULL,
    "rowId" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    CONSTRAINT "SyncOutbox_pkey" PRIMARY KEY ("table", "rowId")
);
CREATE INDEX "SyncOutbox_seq_idx" ON "SyncOutbox"("seq");

-- O'zgargan qatorni navbatga qo'yadi — kassa yozuvi bilan BITTA tranzaksiyada, shuning uchun birortasi
-- tushib qolmaydi. Bulutda va bog'lanmagan serverda CloudLink bo'sh: hech narsa qilmaydi.
-- Argumentlar: birlamchi kalit ustuni, so'ng e'tiborsiz qoldiriladigan ustunlar (faqat ular o'zgarsa yuborilmaydi).
CREATE FUNCTION "sync_enqueue"() RETURNS trigger AS $$
DECLARE
  r JSONB;
  ignored TEXT[] := TG_ARGV[1:];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "CloudLink") THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    r := to_jsonb(OLD);
  ELSE
    r := to_jsonb(NEW);
    IF TG_OP = 'UPDATE' AND (r - ignored) = (to_jsonb(OLD) - ignored) THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO "SyncOutbox" ("table", "rowId") VALUES (TG_TABLE_NAME, (r ->> TG_ARGV[0])::uuid)
  ON CONFLICT ("table", "rowId") DO UPDATE SET "seq" = nextval('"SyncOutbox_seq_seq"');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Ro'yxat apps/api/src/glavniy/sync-tables.ts bilan bir xil bo'lishi kerak (test tekshiradi)
CREATE TRIGGER "sync_enqueue" AFTER INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Staff" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Zone" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Tariff" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id', 'updatedAt');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Package" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id', 'updatedAt');
-- Agent har daqiqada yuboradigan ma'lumot (health, lastSeenAt...) navbatni to'ldirmasin
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Pc" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"(
  'id', 'updatedAt', 'agentKeyHash', 'lastSeenAt', 'macAddress', 'health', 'healthAt', 'hostname', 'localIp', 'publicIp',
  'connectionType', 'linkSpeedMbps', 'agentVersion', 'hardware', 'hardwareAt', 'hardwareChangedAt', 'plugDeviceId',
  'plugSwitch', 'mapX', 'mapY');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "MenuCategory" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "MenuItem" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id', 'updatedAt', 'photoUrl');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "ComboComponent" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "CashShift" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Session" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id', 'warnedAt');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "SessionCashAction" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('requestId');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "Order" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id', 'updatedAt');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "CashMovement" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
CREATE TRIGGER "sync_enqueue" AFTER INSERT OR UPDATE OR DELETE ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION "sync_enqueue"('id');
