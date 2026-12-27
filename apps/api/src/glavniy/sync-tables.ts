import type { Prisma } from '@prisma/client';

/**
 * Glavniydan bulutga boradigan jadvallar, bog'liqlik tartibida (ota jadval oldin). Yangi klub jadvali qo'shilsa
 * va u bulutda ko'rinishi kerak bo'lsa — shu ro'yxatga va migratsiyada `sync_enqueue` triggeriga qo'shiladi.
 */
export interface SyncTable {
  table: string;
  pk: string;
  /** Qator shu klubniki ekani sharti ($1 — clubId) */
  scope: string;
  /** Bulutga yozilmaydigan ustunlar */
  deny?: string[];
  /** Majburan qo'yiladigan qiymatlar */
  force?: Record<string, unknown>;
  refs?: Record<string, string>;
  /** Xodimga havolalar: `required` — noma'lum bo'lsa klub egasi yoziladi, aks holda null */
  users?: Record<string, 'required' | 'optional'>;
  /** Faqat qo'shiladi (bazada UPDATE taqiqlangan) */
  insertOnly?: boolean;
  /** O'chirish ruxsat etilgan; tarix ushlab qolsa — shu SQL ($1 — id) bilan yashiriladi */
  onDelete?: { fallback: string | null };
}

const own = '"clubId" = $1::uuid';
const via = (col: string, table: string, scope = own) =>
  `"${col}" IN (SELECT "id" FROM "${table}" WHERE ${scope})`;

export const SYNC_TABLES: SyncTable[] = [
  {
    table: 'Zone',
    pk: 'id',
    scope: own,
    onDelete: {
      fallback: `UPDATE "Zone" SET "name" = left("name", 80) || ' (o''chirilgan ' || left("id"::text, 8) || ')'
        WHERE "id" = $1::uuid AND "name" NOT LIKE '%(o''chirilgan %'`,
    },
  },
  {
    table: 'Tariff',
    pk: 'id',
    scope: via('zoneId', 'Zone'),
    refs: { zoneId: 'Zone' },
    onDelete: { fallback: 'UPDATE "Tariff" SET "isActive" = false WHERE "id" = $1::uuid' },
  },
  {
    table: 'Package',
    pk: 'id',
    scope: via('zoneId', 'Zone'),
    refs: { zoneId: 'Zone' },
    onDelete: { fallback: 'UPDATE "Package" SET "isActive" = false WHERE "id" = $1::uuid' },
  },
  {
    table: 'Pc',
    pk: 'id',
    scope: own,
    deny: [
      'agentKeyHash',
      'plugDeviceId',
      'plugSwitch',
      'mapX',
      'mapY',
      'health',
      'hardware',
      'publicIp',
      'localIp',
    ],
    refs: { zoneId: 'Zone' },
    // Manfiy raqam — o'chirilgan kompyuter (tarixi bor); panel ro'yxatida ko'rinmaydi
    onDelete: {
      fallback: `UPDATE "Pc" p SET "status" = 'OFFLINE', "mapX" = NULL, "mapY" = NULL, "number" =
          (SELECT LEAST(0, min("number")) - 1 FROM "Pc" WHERE "clubId" = p."clubId")
        WHERE "id" = $1::uuid AND "number" > 0`,
    },
  },
  { table: 'MenuCategory', pk: 'id', scope: own },
  {
    table: 'MenuItem',
    pk: 'id',
    scope: own,
    deny: ['photoUrl'],
    refs: { categoryId: 'MenuCategory' },
  },
  {
    table: 'ComboComponent',
    pk: 'id',
    scope: via('comboId', 'MenuItem'),
    refs: { comboId: 'MenuItem', itemId: 'MenuItem' },
    onDelete: { fallback: null },
  },
  {
    table: 'CashShift',
    pk: 'id',
    scope: own,
    users: { openedById: 'required', closedById: 'optional' },
  },
  {
    table: 'Session',
    pk: 'id',
    scope: own,
    // Glavniyda mijoz hamyoni yo'q: bulutdagi hamyonga hech qachon tegilmasin
    force: { userId: null, payMode: 'CASH' },
    refs: { pcId: 'Pc', shiftId: 'CashShift', tariffId: 'Tariff', packageId: 'Package' },
    users: { openedById: 'required' },
  },
  {
    table: 'SessionCashAction',
    pk: 'requestId',
    scope: via('sessionId', 'Session'),
    refs: { sessionId: 'Session' },
    insertOnly: true,
  },
  {
    table: 'Order',
    pk: 'id',
    scope: own,
    force: { userId: null },
    refs: { pcId: 'Pc', sessionId: 'Session', shiftId: 'CashShift' },
    users: { createdById: 'optional' },
  },
  {
    table: 'OrderItem',
    pk: 'id',
    scope: via('orderId', 'Order'),
    refs: { orderId: 'Order', menuItemId: 'MenuItem' },
  },
  {
    table: 'CashMovement',
    pk: 'id',
    scope: own,
    refs: { shiftId: 'CashShift' },
    users: { staffId: 'required' },
    insertOnly: true,
  },
  {
    table: 'StockMovement',
    pk: 'id',
    scope: own,
    refs: { menuItemId: 'MenuItem' },
    users: { userId: 'optional' },
    insertOnly: true,
  },
];

/** Alohida qoida bilan yoziladi (bulutdagi hisoblarga kirish huquqi bermasligi uchun) */
export const STAFF_SYNC = ['User', 'Staff'] as const;

/** Yuborish tartibi */
export const SYNC_ORDER: string[] = [...STAFF_SYNC, ...SYNC_TABLES.map((t) => t.table)];

export const pkOf = (table: string) => SYNC_TABLES.find((t) => t.table === table)?.pk ?? 'id';

export type Row = Record<string, unknown>;

/** Bazadagi ustunlar bilan qatorda kelganlarining kesishmasi: ikki tomon versiyasi biroz farq qilsa ham ishlaydi. */
export async function writableColumns(
  tx: Prisma.TransactionClient,
  table: string,
  rows: Row[],
  deny: string[] = [],
): Promise<string[]> {
  const cols = await tx.$queryRaw<{ name: string }[]>`
    SELECT column_name AS name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ${table}`;
  const sent = new Set(Object.keys(rows[0] ?? {}));
  return cols.map((c) => c.name).filter((c) => sent.has(c) && !deny.includes(c));
}

/** Qatorlarni qo'shadi; `update` — mavjudini (birlamchi kalit bo'yicha) yangilaydi. */
export async function writeRows(
  tx: Prisma.TransactionClient,
  table: string,
  rows: Row[],
  opts: { pk: string; update: boolean; deny?: string[] },
): Promise<void> {
  if (rows.length === 0) return;
  const cols = await writableColumns(tx, table, rows, opts.deny);
  const list = cols.map((c) => `"${c}"`).join(', ');
  const set = cols
    .filter((c) => c !== opts.pk)
    .map((c) => `"${c}" = EXCLUDED."${c}"`)
    .join(', ');
  await tx.$executeRawUnsafe(
    `INSERT INTO "${table}" (${list})
     SELECT ${list} FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb)
     ON CONFLICT ("${opts.pk}") DO ${opts.update && set ? 'UPDATE SET ' + set : 'NOTHING'}`,
    JSON.stringify(rows),
  );
}

/** Qatorlarning to'liq joriy holati */
export function readRows(
  tx: Prisma.TransactionClient,
  table: string,
  where: string,
  ...params: unknown[]
): Promise<Row[]> {
  return tx
    .$queryRawUnsafe<{ r: Row }[]>(
      `SELECT to_jsonb(t) AS r FROM "${table}" t WHERE ${where}`,
      ...params,
    )
    .then((x) => x.map((y) => y.r));
}
