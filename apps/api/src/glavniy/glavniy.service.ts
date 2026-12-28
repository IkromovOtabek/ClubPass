import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  ClubHosting,
  ClubStatus,
  PcStatus,
  Prisma,
  SessionStatus,
} from '@prisma/client';
import type Redis from 'ioredis';
import {
  clubAccessState,
  GLAVNIY_CODE_LENGTH,
  GLAVNIY_CODE_TTL_SEC,
  isClubUsable,
  SessionEndReason,
  type GlavniyClaimInput,
  type GlavniyClaimResult,
  type GlavniyStatus,
  type SyncPushInput,
} from '@clubpass/shared';
import type { Env } from '../config/env';
import { ClockService, REDIS } from '../infra/infra.module';
import { LicenseIssuer } from '../local/license-issuer';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RemoteSessionsService } from './remote-sessions.service';
import { readRows, SYNC_TABLES, writeRows, type Row, type SyncTable } from './sync-tables';

const DAY_MS = 86_400_000;
/** Avtomatik litsenziya: glavniy shuncha kun internetsiz ishlay oladi */
const LICENSE_DAYS = 30;
/** Shundan kam qolganda yangisi beriladi */
const LICENSE_RENEW_DAYS = 20;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const codeKey = (code: string) => 'glavniy:code:' + sha256(code);
const pick = (row: Row, keys: string[]): Row => Object.fromEntries(keys.map((k) => [k, row[k]]));
const omit = (row: Row, keys: string[]): Row =>
  Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
const unlinked = () =>
  new UnauthorizedException({ code: 'GLAVNIY_UNLINKED', message: "Glavniy bog'lanishi uzilgan" });

/** Bulut tomoni: glavniyni klubga bog'lash va undan kelgan yozuvlarni qabul qilish. */
@Injectable()
export class GlavniyService {
  private readonly logger = new Logger(GlavniyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
    private readonly licenses: LicenseIssuer,
    private readonly realtime: RealtimeService,
    private readonly remote: RemoteSessionsService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Bu endpointlar faqat bulutda: glavniyning o'ziga boshqa glavniy ulanmaydi. */
  private assertCloud(): void {
    if (this.config.get('OFFLINE_MODE', { infer: true })) {
      throw new NotFoundException('Bu server glavniy rejimida');
    }
  }

  async status(clubId: string): Promise<GlavniyStatus> {
    const l = await this.prisma.glavniyLink.findUnique({ where: { clubId } });
    return {
      linked: l !== null,
      computerName: l?.computerName ?? null,
      linkedAt: l?.linkedAt.toISOString() ?? null,
      lastSyncAt: l?.lastSyncAt?.toISOString() ?? null,
      online: l !== null && this.remote.isOnline(clubId),
    };
  }

  /** Glavniyning so'rovi qaysi klubniki (maxfiy kalit bo'yicha) */
  async authenticate(secret: string | undefined): Promise<string> {
    this.assertCloud();
    if (!secret) throw unlinked();
    const l = await this.prisma.glavniyLink.findUnique({
      where: { secretHash: sha256(secret) },
      select: { clubId: true },
    });
    if (!l) throw unlinked();
    return l.clubId;
  }

  async assertPc(clubId: string, pcId: string): Promise<void> {
    const n = await this.prisma.pc.count({ where: { id: pcId, clubId, archivedAt: null } });
    if (n === 0) throw new NotFoundException('Kompyuter topilmadi');
  }

  async createCode(clubId: string): Promise<{ code: string; expiresAt: Date }> {
    this.assertCloud();
    await this.assertIdle(this.prisma, clubId);
    const code = Array.from(
      { length: GLAVNIY_CODE_LENGTH },
      () => ALPHABET[randomInt(ALPHABET.length)],
    ).join('');
    // Yangi kod eskisini bekor qiladi
    const latest = 'glavniy:latest:' + clubId;
    const previous = await this.redis.get(latest);
    if (previous) await this.redis.del(previous);
    await this.redis.set(codeKey(code), clubId, 'EX', GLAVNIY_CODE_TTL_SEC);
    await this.redis.set(latest, codeKey(code), 'EX', GLAVNIY_CODE_TTL_SEC);
    return {
      code: code.slice(0, 5) + '-' + code.slice(5),
      expiresAt: new Date(this.clock.now().getTime() + GLAVNIY_CODE_TTL_SEC * 1000),
    };
  }

  /** Bulutda ochiq ish qolmasin: aks holda u glavniyga ham o'tmaydi, bulutda ham yopib bo'lmaydi. */
  private async assertIdle(tx: Prisma.TransactionClient, clubId: string): Promise<void> {
    const club = await tx.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { glavniyLinkedAt: true },
    });
    // Bog'langan klubda ochiq sessiyalar — glavniynikining nusxasi
    if (club.glavniyLinkedAt) return;
    const [sessions, shifts, bookings] = await Promise.all([
      tx.session.count({ where: { clubId, status: SessionStatus.ACTIVE } }),
      tx.cashShift.count({ where: { clubId, closedAt: null } }),
      tx.booking.count({ where: { clubId, status: BookingStatus.BOOKED } }),
    ]);
    const open = [
      sessions && `${sessions} ta ochiq sessiya`,
      shifts && 'ochiq kassa smenasi',
      bookings && `${bookings} ta faol bron`,
    ].filter(Boolean);
    if (open.length) {
      throw new ConflictException({
        code: 'GLAVNIY_CLUB_BUSY',
        message: 'Avval yakunlang: ' + open.join(', '),
      });
    }
  }

  async claim(input: GlavniyClaimInput): Promise<GlavniyClaimResult> {
    this.assertCloud();
    const clubId = await this.redis.get(codeKey(input.code));
    if (!clubId) throw new GoneException("Kod noto'g'ri yoki muddati o'tgan");
    if (input.clubId && input.clubId !== clubId) {
      throw new ConflictException('Bu kod boshqa klubniki');
    }
    const secret = 'gls_' + randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const result = await this.prisma.$transaction(
      async (tx) => {
        // Tashqi kalit tekshiruvi klub qatorini ushlaydi: ayni damda ochilayotgan sessiya/smena kutib turadi yoki ko'rinadi
        await tx.$queryRaw`SELECT 1 FROM "Club" WHERE "id" = ${clubId}::uuid FOR UPDATE`;
        const club = await tx.club.findUnique({ where: { id: clubId } });
        if (!club) throw new GoneException("Kod noto'g'ri yoki muddati o'tgan");
        if (!isClubUsable(clubAccessState(club, now))) {
          throw new ForbiddenException({ code: 'CLUB_BLOCKED', message: "Klub to'xtatilgan" });
        }
        await this.assertIdle(tx, clubId);
        // Bo'sh glavniy (kompyuter almashgan): eskisining ochiq sessiyalari endi hech qachon tugamaydi
        if (!input.clubId) await this.closeMirrored(tx, clubId);
        const staff = await tx.staff.findMany({ where: { clubId }, select: { userId: true } });
        const previous = await tx.glavniyLink.findUnique({ where: { clubId } });
        const link = {
          secretHash: sha256(secret),
          serverId: input.serverId,
          computerName: input.computerName,
          linkedAt: now,
          lastSyncAt: null,
          lastBatch: 0,
          userIds: [
            ...new Set([club.ownerId, ...staff.map((s) => s.userId), ...(previous?.userIds ?? [])]),
          ],
        };
        await tx.glavniyLink.upsert({
          where: { clubId },
          create: { clubId, ...link },
          update: link,
        });
        await tx.club.update({
          where: { id: clubId },
          data: { glavniyLinkedAt: now, hosting: ClubHosting.GLAVNIY },
        });
        return {
          clubName: club.name,
          tables: input.clubId ? [] : await this.snapshot(tx, clubId, now),
          assets: input.clubId
            ? []
            : await tx.clubAsset.findMany({
                where: { clubId, kind: { not: 'PHOTO' } },
                select: { id: true, kind: true, mime: true, size: true },
              }),
        };
      },
      { timeout: 60_000 },
    );
    // Kod faqat muvaffaqiyatdan keyin o'chadi; ikki marta ishlatilsa ikkinchisi yangi kalit oladi, birinchisi o'chadi
    await this.redis.del(codeKey(input.code));
    await this.dropAgents(clubId);
    this.logger.log(`Klub ${clubId} glavniyga bog'landi (${input.computerName ?? input.serverId})`);
    return { secret, clubId, license: await this.license(clubId, input.serverId, null), ...result };
  }

  /** Glavniy uchun sozlamalar. Mijozlar, hamyonlar, tarix va bulut sirlari (2FA, kamera, rozetka) kirmaydi. */
  private async snapshot(tx: Prisma.TransactionClient, clubId: string, now: Date) {
    const inClub = 't."clubId" = $1::uuid';
    const inZone = 't."zoneId" IN (SELECT "id" FROM "Zone" WHERE "clubId" = $1::uuid)';
    const read = (table: string, where = inClub) => readRows(tx, table, where, clubId);
    const club = (await read('Club', 't."id" = $1::uuid'))[0]!;
    const users = await read(
      'User',
      `t."id" IN (SELECT "userId" FROM "Staff" WHERE "clubId" = $1::uuid
        UNION SELECT "ownerId" FROM "Club" WHERE "id" = $1::uuid)`,
    );
    const trialDays = this.config.get('CLUB_TRIAL_DAYS', { infer: true });
    return [
      {
        table: 'User',
        rows: users.map((u) =>
          pick(u, [
            'id',
            'login',
            'passwordHash',
            'firstName',
            'phone',
            'pinHash',
            'uiLayout',
            'createdAt',
            'updatedAt',
          ]),
        ),
      },
      {
        table: 'Club',
        rows: [
          {
            ...omit(club, ['glavniyLinkedAt', 'localServerId', 'licenseExpiresAt', 'platformNote']),
            // Litsenziya kelguncha sinov; keyin holatni glavniydagi litsenziya boshqaradi
            status: ClubStatus.TRIAL,
            trialEndsAt:
              (club.status === ClubStatus.TRIAL && club.trialEndsAt) ||
              new Date(now.getTime() + trialDays * DAY_MS),
            // 2FA sirlari bulutdan chiqmaydi — glavniyda majburiy bo'lsa hech kim kira olmasdi
            require2fa: false,
            hosting: ClubHosting.OFFLINE,
            walletFundingBalance: 0,
            isListed: false,
          },
        ],
      },
      { table: 'Staff', rows: await read('Staff') },
      { table: 'Zone', rows: await read('Zone') },
      { table: 'Tariff', rows: await read('Tariff', inZone) },
      { table: 'Package', rows: await read('Package', inZone) },
      {
        table: 'Pc',
        rows: (await read('Pc', inClub + ' AND t."archivedAt" IS NULL AND t."number" > 0')).map(
          (p) =>
            pick(p, [
              'id',
              'clubId',
              'zoneId',
              'number',
              'mapX',
              'mapY',
              'macAddress',
              'hostname',
              'createdAt',
              'updatedAt',
            ]),
        ),
      },
      { table: 'MenuCategory', rows: await read('MenuCategory') },
      { table: 'MenuItem', rows: await read('MenuItem') },
      {
        table: 'ComboComponent',
        rows: await read(
          'ComboComponent',
          't."comboId" IN (SELECT "id" FROM "MenuItem" WHERE "clubId" = $1::uuid)',
        ),
      },
      { table: 'Game', rows: await read('Game') },
      { table: 'PcBanner', rows: await read('PcBanner') },
      { table: 'ClubNews', rows: await read('ClubNews') },
      { table: 'BlockedApp', rows: await read('BlockedApp') },
    ];
  }

  /**
   * Glavniydan kelgan to'plam. Bir martadan yozilishi: qator o'z ID'si bilan keladi (takror — o'sha qator),
   * to'plam raqami esa kechikkan eski so'rovni to'xtatadi. Hammasi bitta tranzaksiyada.
   */
  async push(secret: string | undefined, input: SyncPushInput) {
    this.assertCloud();
    if (!secret) throw unlinked();
    const now = this.clock.now();
    const { link, outcome, holds } = await this.prisma.$transaction(
      async (tx) => {
        const [l] = await tx.$queryRaw<
          {
            clubId: string;
            serverId: string;
            lastBatch: number;
            userIds: string[];
            ownerId: string;
            status: ClubStatus;
            trialEndsAt: Date | null;
          }[]
        >`
          SELECT l."clubId", l."serverId", l."lastBatch", l."userIds"::text[] AS "userIds", c."ownerId",
            c."status", c."trialEndsAt"
          FROM "GlavniyLink" l JOIN "Club" c ON c."id" = l."clubId"
          WHERE l."secretHash" = ${sha256(secret)} FOR UPDATE OF l`;
        if (!l) throw unlinked();
        if (input.batch <= l.lastBatch) {
          throw new ConflictException({
            code: 'SYNC_STALE',
            lastBatch: l.lastBatch,
            message: "Eski to'plam",
          });
        }
        const users = new Set(l.userIds);
        const changes = new Map(input.changes.map((c) => [c.table, c]));
        await this.applyStaff(tx, l.clubId, users, changes);
        // O'chirilgan kompyuter raqamini shu to'plamdagi yangisi olishi mumkin — avval bo'shatiladi
        await tx.pc.updateMany({
          where: {
            clubId: l.clubId,
            id: { in: changes.get('Pc')?.deleted ?? [] },
            archivedAt: null,
          },
          data: { archivedAt: now },
        });
        // Hamyon sessiyalari: egasi — bulutda pul ushlangan mijoz
        const owners = await this.remote.owners(tx, l.clubId, [
          ...(changes.get('Session')?.rows ?? []).map((r) => String(r.id)),
          ...(changes.get('Order')?.rows ?? []).flatMap((r) =>
            r.sessionId ? [String(r.sessionId)] : [],
          ),
        ]);
        for (const t of SYNC_TABLES) {
          const rows = changes.get(t.table)?.rows ?? [];
          if (rows.length) await this.applyRows(tx, t, l.clubId, l.ownerId, users, owners, rows);
        }
        for (const t of [...SYNC_TABLES].reverse()) {
          if (t.onDelete)
            await this.applyDeletes(tx, t, l.clubId, changes.get(t.table)?.deleted ?? []);
        }
        const applied = await this.remote.applyStates(
          tx,
          l.clubId,
          input.holds ?? [],
          isClubUsable(clubAccessState(l, now)),
        );
        await tx.glavniyLink.update({
          where: { clubId: l.clubId },
          data: { lastBatch: input.batch, lastSyncAt: now, userIds: [...users] },
        });
        return { link: l, ...applied };
      },
      { timeout: 60_000 },
    );
    await this.remote.afterPush(outcome);
    return { license: await this.license(link.clubId, link.serverId, input.licenseUntil), holds };
  }

  /**
   * Xodimlar. Glavniy bulutdagi hisobni o'zgartira olmaydi (parol, login, boshqa klub): glavniyda qo'shilgan
   * xodim bulutda faqat ismi bilan, loginsiz yaratiladi — hisobotda ko'rinadi, bulut paneliga kira olmaydi.
   */
  private async applyStaff(
    tx: Prisma.TransactionClient,
    clubId: string,
    users: Set<string>,
    changes: Map<string, SyncPushInput['changes'][number]>,
  ): Promise<void> {
    for (const r of changes.get('User')?.rows ?? []) {
      const id = String(r.id);
      if (users.has(id)) continue;
      const { count } = await tx.user.createMany({
        data: { id, firstName: typeof r.firstName === 'string' ? r.firstName.slice(0, 100) : null },
        skipDuplicates: true,
      });
      if (count) users.add(id);
    }
    const staff = changes.get('Staff');
    if (!staff) return;
    // Egasining yozuvi bulutda himoyalangan
    await tx.staff.deleteMany({
      where: { clubId, id: { in: staff.deleted }, role: { not: 'OWNER' } },
    });
    for (const r of staff.rows) {
      const userId = String(r.userId);
      const role = r.role === 'ADMIN' || r.role === 'CASHIER' ? r.role : null;
      if (!role || !users.has(userId)) continue;
      const current = await tx.staff.findUnique({ where: { clubId_userId: { clubId, userId } } });
      if (current?.role === 'OWNER') continue;
      const id = String(r.id);
      const taken = await tx.staff.findUnique({ where: { id }, select: { clubId: true } });
      if (taken && taken.clubId !== clubId) throw this.rejected('Staff', 'qator boshqa klubniki');
      // Xodim o'chirilib qayta qo'shilgan: eski yozuvning kechroq keladigan o'chirilishi yangisiga tegmasin
      if (current) {
        await tx.staff.update({ where: { id: current.id }, data: { role, ...(!taken && { id }) } });
      } else if (!taken) {
        await tx.staff.create({ data: { id, clubId, userId, role } });
      }
    }
  }

  private async applyRows(
    tx: Prisma.TransactionClient,
    t: SyncTable,
    clubId: string,
    ownerId: string,
    users: Set<string>,
    owners: Map<string, string>,
    input: Row[],
  ): Promise<void> {
    const rows = input.map((r) => {
      const row: Row = { ...r, ...('clubId' in r && { clubId }), ...t.force };
      for (const [col, kind] of Object.entries(t.users ?? {})) {
        if (row[col] == null || !users.has(String(row[col]))) {
          row[col] = kind === 'required' ? ownerId : null;
        }
      }
      const customer = owners.get(String(t.table === 'Session' ? r.id : r.sessionId));
      if (customer && t.table === 'Session') {
        Object.assign(row, { userId: customer, payMode: 'WALLET', openedById: null });
      } else if (customer && t.table === 'Order') {
        row.userId = customer;
      }
      return row;
    });
    const ids = rows.map((r) => String(r[t.pk]));
    const [foreign] = await tx.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM "${t.table}" WHERE "${t.pk}" = ANY($2::uuid[]) AND NOT (${t.scope})`,
      clubId,
      ids,
    );
    if (foreign!.n > 0) throw this.rejected(t.table, 'qator boshqa klubniki');
    for (const [col, target] of Object.entries(t.refs ?? {})) {
      const refs = [
        ...new Set(
          rows
            .map((r) => r[col])
            .filter((v) => v != null)
            .map(String),
        ),
      ];
      if (refs.length === 0) continue;
      const scope = SYNC_TABLES.find((x) => x.table === target)!.scope;
      const [found] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM "${target}" WHERE "id" = ANY($2::uuid[]) AND ${scope}`,
        clubId,
        refs,
      );
      if (found!.n !== refs.length) throw this.rejected(t.table, `${col} topilmadi`);
    }
    await this.makeRoom(tx, t.table, clubId, rows);
    await writeRows(tx, t.table, rows, { pk: t.pk, update: !t.insertOnly, deny: t.deny });
  }

  /**
   * Yagona qiymatlar (kompyuter raqami, zona nomi, PC'dagi faol sessiya, ochiq smena). Eski egasi ham o'zgargan,
   * lekin uning qatori keyinroq (yoki shu so'rovda pastroqda) keladi — vaqtincha bo'shatiladi, keyin o'z qiymatini oladi.
   */
  private async makeRoom(
    tx: Prisma.TransactionClient,
    table: string,
    clubId: string,
    rows: Row[],
  ): Promise<void> {
    const json = JSON.stringify(rows);
    if (table === 'Pc') {
      await tx.$executeRaw`
        UPDATE "Pc" p SET "number" = m."low" - x."rn" FROM (
          SELECT p2."id", row_number() OVER () AS "rn" FROM "Pc" p2
          JOIN jsonb_to_recordset(${json}::jsonb) AS n("id" uuid, "number" int, "archivedAt" timestamp)
            ON n."number" = p2."number" AND n."id" <> p2."id" AND n."archivedAt" IS NULL
          WHERE p2."clubId" = ${clubId}::uuid AND p2."archivedAt" IS NULL
        ) x, (SELECT LEAST(0, min("number")) AS "low" FROM "Pc" WHERE "clubId" = ${clubId}::uuid) m
        WHERE p."id" = x."id"`;
    } else if (table === 'Zone' || table === 'MenuCategory') {
      await tx.$executeRawUnsafe(
        `UPDATE "${table}" z SET "name" = left(z."name", 80) || ' #' || left(z."id"::text, 8)
         FROM jsonb_to_recordset($1::jsonb) AS n("id" uuid, "name" text)
         WHERE z."clubId" = $2::uuid AND z."name" = n."name" AND z."id" <> n."id"`,
        json,
        clubId,
      );
    } else if (table === 'ComboComponent') {
      // Combo tarkibi har saqlashda yangi ID'lar bilan qayta yoziladi
      await tx.$executeRaw`
        DELETE FROM "ComboComponent" c USING jsonb_to_recordset(${json}::jsonb)
          AS n("id" uuid, "comboId" uuid, "itemId" uuid)
        WHERE c."comboId" = n."comboId" AND c."itemId" = n."itemId" AND c."id" <> n."id"`;
    } else if (table === 'Session') {
      // Mijoz (pul hisob-kitobi majburan yopilgach) boshqa klubda o'ynayotgan bo'lsa — nusxa yopiq yoziladi
      const active = rows.filter((r) => r.status === 'ACTIVE' && r.userId);
      const elsewhere = await tx.session.findMany({
        where: {
          status: SessionStatus.ACTIVE,
          clubId: { not: clubId },
          userId: { in: active.map((r) => String(r.userId)) },
        },
        select: { userId: true },
      });
      for (const r of active) {
        if (elsewhere.some((s) => s.userId === r.userId)) {
          Object.assign(r, { status: 'ENDED', endedAt: r.paidUntil });
        }
      }
      await tx.$executeRaw`
        UPDATE "Session" s SET "status" = 'ENDED', "endedAt" = COALESCE(s."endedAt", s."paidUntil")
        FROM jsonb_to_recordset(${json}::jsonb) AS n("id" uuid, "pcId" uuid, "userId" uuid, "status" text)
        WHERE n."status" = 'ACTIVE' AND s."status" = 'ACTIVE' AND s."id" <> n."id"
          AND (s."pcId" = n."pcId" OR (s."userId" = n."userId" AND s."clubId" = ${clubId}::uuid))`;
    } else if (table === 'CashShift') {
      await tx.$executeRaw`
        UPDATE "CashShift" s SET "closedAt" = n."openedAt"
        FROM jsonb_to_recordset(${json}::jsonb) AS n("id" uuid, "openedAt" timestamp, "closedAt" timestamp)
        WHERE n."closedAt" IS NULL AND s."clubId" = ${clubId}::uuid AND s."closedAt" IS NULL AND s."id" <> n."id"`;
    }
  }

  private async applyDeletes(
    tx: Prisma.TransactionClient,
    t: SyncTable,
    clubId: string,
    ids: string[],
  ): Promise<void> {
    if (ids.length === 0) return;
    const own = await tx.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "${t.pk}"::text AS id FROM "${t.table}" WHERE "${t.pk}" = ANY($2::uuid[]) AND ${t.scope}`,
      clubId,
      ids,
    );
    for (const { id } of own) {
      await tx.$executeRawUnsafe('SAVEPOINT del');
      try {
        await tx.$executeRawUnsafe(`DELETE FROM "${t.table}" WHERE "${t.pk}" = $1::uuid`, id);
      } catch {
        // Bulutda eski tarixi bor (glavniyda yo'q) — o'chirib bo'lmaydi, yashiriladi
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT del');
        if (t.onDelete?.fallback) await tx.$executeRawUnsafe(t.onDelete.fallback, id);
      }
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT del');
    }
  }

  private rejected(table: string, why: string) {
    return new BadRequestException({ code: 'SYNC_REJECTED', message: `${table}: ${why}` });
  }

  /** Klub egasi bog'lanishni uzadi: klub yana bulutdan boshqariladi. */
  async unlink(clubId: string): Promise<GlavniyStatus> {
    this.assertCloud();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.glavniyLink.deleteMany({ where: { clubId } });
      if (!count) throw new NotFoundException("Klub glavniyga bog'lanmagan");
      await this.closeMirrored(tx, clubId);
      await tx.club.update({
        where: { id: clubId },
        data: { glavniyLinkedAt: null, hosting: ClubHosting.ONLINE },
      });
    });
    return this.status(clubId);
  }

  /** Glavniyning ochiq sessiyalari bulutda yopiladi — hisoblangan summaga tegilmaydi, billing ularni davom ettirmasin. */
  private async closeMirrored(tx: Prisma.TransactionClient, clubId: string): Promise<void> {
    await this.remote.settleClub(tx, clubId);
    await tx.$executeRaw`
      UPDATE "Session" SET "status" = 'ENDED', "endReason" = ${SessionEndReason.Admin},
        "endedAt" = LEAST("paidUntil", ${this.clock.now()}::timestamptz AT TIME ZONE 'UTC')
      WHERE "clubId" = ${clubId}::uuid AND "status" = 'ACTIVE'`;
    await tx.pc.updateMany({
      where: { clubId, status: { not: PcStatus.OFFLINE } },
      data: { status: PcStatus.OFFLINE },
    });
  }

  private async dropAgents(clubId: string): Promise<void> {
    const pcs = await this.prisma.pc.findMany({ where: { clubId }, select: { id: true } });
    for (const { id } of pcs) this.realtime.disconnectAgent(id);
  }

  /** Klub bulutda faol bo'lsa va imzo kaliti sozlangan bo'lsa — litsenziya o'zi uzayadi. */
  private async license(
    clubId: string,
    serverId: string,
    until: string | null,
  ): Promise<string | null> {
    const now = this.clock.now().getTime();
    if (!this.licenses.enabled) return null;
    if (until && Date.parse(until) - now > LICENSE_RENEW_DAYS * DAY_MS) return null;
    const club = await this.prisma.club.findUniqueOrThrow({ where: { id: clubId } });
    if (!isClubUsable(clubAccessState(club, new Date(now)))) return null;
    let expires = now + LICENSE_DAYS * DAY_MS;
    if (club.status === ClubStatus.TRIAL && club.trialEndsAt) {
      expires = Math.min(expires, club.trialEndsAt.getTime());
    }
    if (until && expires <= Date.parse(until)) return null;
    const expiresAt = new Date(expires);
    try {
      const key = this.licenses.issue({
        serverId,
        club: club.name.slice(0, 120),
        issuedAt: new Date(now).toISOString(),
        expiresAt: expiresAt.toISOString(),
      });
      await this.prisma.club.update({
        where: { id: clubId },
        data: { localServerId: serverId, licenseExpiresAt: expiresAt },
      });
      return key;
    } catch (e) {
      // Litsenziya chiqmasa ham yozuvlar qabul qilinaveradi
      this.logger.error('Glavniy litsenziyasi chiqmadi: ' + String(e));
      return null;
    }
  }
}
