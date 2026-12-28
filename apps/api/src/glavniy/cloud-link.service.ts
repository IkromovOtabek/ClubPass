import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LedgerType, OrderStatus, Prisma, SessionStatus, type CloudLink } from '@prisma/client';
import {
  glavniyAssetSchema,
  glavniyClaimResultSchema,
  ServerToAgentEvent,
  syncPushResultSchema,
  type CloudLinkStatus,
  type GlavniyAsset,
  type HoldState,
  type LinkCloudInput,
  type SyncPushInput,
} from '@clubpass/shared';
import { z } from 'zod';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { LocalService } from '../local/local.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { WalletService } from '../wallet/wallet.service';
import { pkOf, readRows, SYNC_ORDER, writeRows } from './sync-tables';

const TICK_MS = 15_000;
const TIMEOUT_MS = 30_000;
/** Yozuv bo'lmasa ham shuncha vaqtda bir aloqa: bulutda «oxirgi aloqa» va litsenziya yangilanadi */
const HEARTBEAT_MS = 5 * 60_000;
const BATCH_ROWS = 100;
/** Bulutdan yuklab olishda ruxsat etilgan jadvallar */
const IMPORT_TABLES = new Set([
  'User',
  'Club',
  'Staff',
  'Zone',
  'Tariff',
  'Package',
  'Pc',
  'MenuCategory',
  'MenuItem',
  'ComboComponent',
  'Game',
  'PcBanner',
  'ClubNews',
  'BlockedApp',
]);

/** Bulut javobi: `code` — server xato kodi; status 0 — ulanib bo'lmadi */
export class CloudError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: { code?: string; lastBatch?: number } = {},
  ) {
    super(message);
  }
}

/** Klub serveri (glavniy) tomoni: bulutdan sozlamalarni olish va yozuvlarni fonda yuborish. */
@Injectable()
export class CloudLinkService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CloudLinkService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
    private readonly local: LocalService,
    private readonly realtime: RealtimeService,
    private readonly wallets: WalletService,
  ) {}

  /** Buyruq kanali holati (CloudRelayService yangilaydi) */
  online = false;

  onModuleInit(): void {
    if (!this.offline || !this.config.get('BILLING_WORKER_ENABLED', { infer: true })) return;
    this.timer = setInterval(() => void this.sync(), TICK_MS);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  private get offline(): boolean {
    return this.config.get('OFFLINE_MODE', { infer: true });
  }

  async status(): Promise<CloudLinkStatus> {
    const [link, pending] = await Promise.all([
      this.prisma.cloudLink.findUnique({ where: { id: 1 } }),
      this.prisma.syncOutbox.count(),
    ]);
    return {
      linked: link !== null,
      revoked: !!link?.revokedAt,
      url: link?.url ?? null,
      lastSyncAt: link?.lastSyncAt?.toISOString() ?? null,
      lastError: link?.lastError ?? null,
      online: this.online,
      pending,
    };
  }

  /** `clubId` null — bo'sh server: klub bulutdan ko'chiriladi. Aks holda shu klub qayta bog'lanadi. */
  async link(input: LinkCloudInput, clubId: string | null): Promise<CloudLinkStatus> {
    if (!this.offline) throw new NotFoundException('Bu server glavniy rejimida emas');
    await this.assertLinkable(this.prisma, clubId);
    const { serverId, computerName } = await this.local.status();
    const url = await this.resolveUrl(input.url);
    const claimed = await this.call(
      url + '/glavniy/claim',
      { code: input.code, serverId: serverId!, computerName, clubId },
      glavniyClaimResultSchema,
    ).catch((e: unknown) => {
      if (e instanceof CloudError && e.status >= 400 && e.status < 500) {
        throw new HttpException(
          { message: e.message, code: e.body.code },
          e.status === 401 ? 400 : e.status,
        );
      }
      throw new BadGatewayException((e as Error).message);
    });
    if (clubId && claimed.clubId !== clubId) throw new ConflictException('Bu kod boshqa klubniki');

    await this.prisma.$transaction(
      async (tx) => {
        // Ikki marta bosilsa ikkinchisi kutadi va rad etiladi
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('cloud-link'))`;
        await this.assertLinkable(tx, clubId);
        for (const { table, rows } of claimed.tables) {
          if (!IMPORT_TABLES.has(table)) throw new BadGatewayException("Noma'lum jadval: " + table);
          await writeRows(tx, table, rows, { pk: 'id', update: false });
        }
        const data = {
          url,
          clubId: claimed.clubId,
          secret: this.encrypt(claimed.secret),
          linkedAt: this.clock.now(),
          lastBatch: 0,
          lastSyncAt: null,
          lastError: null,
          revokedAt: null,
          ...(!clubId && { pendingAssets: claimed.assets }),
        };
        // Import qilingan qatorlar navbatga tushmasin — bog'lanish oxirida yoziladi
        await tx.cloudLink.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
        // Uzilish paytida bulutdagi nusxa o'zgargan bo'lishi mumkin: hammasi qaytadan yuboriladi
        if (clubId) {
          for (const table of SYNC_ORDER) {
            await tx.$executeRawUnsafe(
              `INSERT INTO "SyncOutbox" ("table", "rowId") SELECT '${table}', "${pkOf(table)}" FROM "${table}"
               ON CONFLICT ("table", "rowId") DO UPDATE SET "seq" = nextval('"SyncOutbox_seq_seq"')`,
            );
          }
        }
      },
      { timeout: 120_000 },
    );
    await this.installLicense(claimed.license);
    this.logger.log(`Bulutga bog'landi: ${claimed.clubName} (${url})`);
    return this.status();
  }

  private async assertLinkable(tx: Prisma.TransactionClient, clubId: string | null): Promise<void> {
    if (clubId === null) {
      if (await tx.club.count()) {
        throw new ConflictException({
          code: 'GLAVNIY_NOT_EMPTY',
          message: 'Bu serverda klub bor. Bulutdagi klub faqat bo‘sh serverga ko‘chiriladi',
        });
      }
      return;
    }
    const link = await tx.cloudLink.findUnique({ where: { id: 1 } });
    if (!link) {
      throw new ConflictException({
        code: 'GLAVNIY_LOCAL_CLUB',
        message: 'Klub shu serverning o‘zida ochilgan — bulutga bog‘lab bo‘lmaydi',
      });
    }
    if (!link.revokedAt) throw new ConflictException("Klub allaqachon bog'langan");
  }

  /** Panel manzili ham, API manzili ham bo'laveradi: ishlaydiganini topadi. Kalit faqat HTTPS orqali yuradi. */
  private async resolveUrl(input: string): Promise<string> {
    let base: URL;
    try {
      base = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
    } catch {
      throw new BadRequestException("Bulut manzili noto'g'ri");
    }
    const loopback = ['localhost', '127.0.0.1'].includes(base.hostname);
    if (base.protocol !== 'https:' && !loopback) {
      throw new BadRequestException('Bulut manzili https:// bilan boshlanishi kerak');
    }
    const root = (base.origin + base.pathname).replace(/\/+$/, '');
    const seen = z.object({ offline: z.literal(false) });
    let last: unknown;
    for (const url of root.endsWith('/api') ? [root] : [root + '/api', root]) {
      try {
        await this.call(url + '/local/status', undefined, seen);
        return url;
      } catch (e) {
        last = e;
      }
    }
    if (last instanceof CloudError && last.status > 0) {
      throw new BadRequestException('Bu manzilda ClubPass buluti topilmadi');
    }
    throw new BadGatewayException("Bulutga ulanib bo'lmadi: internetni tekshiring");
  }

  /** Bog'langan bulutga so'rov; bog'lanmagan bo'lsa CloudError(0). */
  async request<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    opts: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    const link = await this.prisma.cloudLink.findUnique({ where: { id: 1 } });
    if (!link || link.revokedAt) throw new CloudError(0, "Klub bulutga bog'lanmagan");
    return this.call(
      link.url + path,
      body,
      schema,
      { 'x-glavniy-secret': this.decrypt(link.secret) },
      opts,
    );
  }

  private async call<T>(
    url: string,
    body: unknown,
    schema: z.ZodType<T>,
    headers: Record<string, string> = {},
    opts: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([
          AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
          ...(opts.signal ? [opts.signal] : []),
        ]),
      });
      text = await res.text();
    } catch {
      throw new CloudError(0, "Internet yo'q yoki bulut javob bermayapti");
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      const e = (json ?? {}) as { message?: unknown; code?: string; lastBatch?: number };
      throw new CloudError(
        res.status,
        typeof e.message === 'string' ? e.message : 'Bulut xatosi ' + res.status,
        { code: e.code, lastBatch: e.lastBatch },
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new CloudError(res.status, "Bulut javobi noto'g'ri");
    return parsed.data;
  }

  /** Navbatni bo'shatadi. Bir vaqtda bittasi ishlaydi; xato bo'lsa yozuvlar navbatda qoladi. */
  sync(): Promise<void> {
    this.running ??= this.drain()
      .catch((e) => this.logger.error('Bulutga yuborishda xato: ' + String(e)))
      .finally(() => (this.running = undefined));
    return this.running;
  }

  private async drain(): Promise<void> {
    let sent = 0;
    for (;;) {
      const link = await this.prisma.cloudLink.findUnique({ where: { id: 1 } });
      if (!link || link.revokedAt || this.stopped) return;
      const now = this.clock.now();
      const pending = await this.prisma.syncOutbox.count({ take: 1 });
      const idleMs = now.getTime() - (link.lastSyncAt?.getTime() ?? 0);
      if (!pending && idleMs < HEARTBEAT_MS) break;
      try {
        sent += await this.pushBatch(link);
      } catch (e) {
        if (!(e instanceof CloudError)) throw e;
        if (e.body.code === 'SYNC_STALE' && (e.body.lastBatch ?? 0) > link.lastBatch) {
          // Glavniy bazasi zaxiradan tiklangan: raqam bulutdagidan davom etadi
          await this.prisma.cloudLink.update({
            where: { id: 1 },
            data: { lastBatch: e.body.lastBatch },
          });
          continue;
        }
        const revoked = e.body.code === 'GLAVNIY_UNLINKED';
        if (e.message !== link.lastError) this.logger.warn('Bulutga yuborilmadi: ' + e.message);
        await this.prisma.cloudLink.update({
          where: { id: 1 },
          data: { lastError: e.message, ...(revoked && { revokedAt: now }) },
        });
        return;
      }
    }
    if (sent) this.logger.log(`Bulutga ${sent} ta yozuv yuborildi`);
    await this.fetchAssets();
  }

  private async pushBatch(link: CloudLink): Promise<number> {
    const { batch, entries, changes, holds } = await this.readBatch();
    const license = (await this.local.status()).license;
    const body: SyncPushInput = {
      batch,
      changes,
      holds,
      licenseUntil: license?.state === 'VALID' ? license.expiresAt : null,
    };
    const res = await this.call(link.url + '/glavniy/sync', body, syncPushResultSchema, {
      'x-glavniy-secret': this.decrypt(link.secret),
    });
    await this.prisma.$transaction([
      // Yuborish paytida yana o'zgargan qator (seq boshqa) navbatda qoladi. SKIP LOCKED: kassa
      // tranzaksiyasini kutmaymiz, demak u bilan o'zaro qulflanib (deadlock) uni yiqitmaymiz ham.
      this.prisma.$executeRaw`
        DELETE FROM "SyncOutbox" WHERE ("table", "rowId") IN (
          SELECT o."table", o."rowId" FROM "SyncOutbox" o
          JOIN jsonb_to_recordset(${JSON.stringify(entries)}::jsonb) AS s("table" text, "rowId" uuid, "seq" bigint)
            ON s."table" = o."table" AND s."rowId" = o."rowId" AND s."seq" = o."seq"
          FOR UPDATE OF o SKIP LOCKED)`,
      this.prisma.cloudLink.update({
        where: { id: 1 },
        data: { lastSyncAt: this.clock.now(), lastError: null },
      }),
    ]);
    await this.installLicense(res.license);
    for (const h of res.holds ?? []) await this.growHold(h);
    return entries.length;
  }

  /** Bulut yana pul ushladi: farqi sessiya cho'ntagiga qo'shiladi (jami summa keladi — takror zararsiz). */
  private async growHold(total: { sessionId: string; main: string; bonus: string }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "WalletHold" WHERE "id" = ${total.sessionId}::uuid FOR UPDATE`;
      const h = await tx.walletHold.findUnique({ where: { id: total.sessionId } });
      const session = await tx.session.findUnique({ where: { id: total.sessionId } });
      if (!h || session?.status !== SessionStatus.ACTIVE) return;
      const main = BigInt(total.main) - h.main;
      const bonus = BigInt(total.bonus) - h.bonus;
      if (main < 0n || bonus < 0n || main + bonus === 0n) return;
      const parts = h.parts + 1;
      await this.wallets.applySplit(
        {
          walletId: h.walletId,
          clubId: h.clubId,
          type: LedgerType.HOLD,
          refId: h.id,
          idempotencyKey: `hold:${h.id}:${parts}`,
        },
        { main, bonus },
        tx,
      );
      await tx.walletHold.update({
        where: { id: h.id },
        data: { main: h.main + main, bonus: h.bonus + bonus, parts },
      });
    });
  }

  /** Hamyon sessiyalarining to'liq holati: shu to'plamdagi sessiya va buyurtmalarga tegishlilari */
  private async readHolds(
    tx: Prisma.TransactionClient,
    changes: SyncPushInput['changes'],
  ): Promise<HoldState[]> {
    const rows = (table: string) => changes.find((c) => c.table === table)?.rows ?? [];
    const ids = [
      ...rows('Session').map((r) => String(r.id)),
      ...rows('Order').flatMap((r) => (r.sessionId ? [String(r.sessionId)] : [])),
    ];
    if (ids.length === 0) return [];
    const holds = await tx.walletHold.findMany({ where: { id: { in: ids } } });
    const states: HoldState[] = [];
    for (const h of holds) {
      const session = await tx.session.findUnique({
        where: { id: h.id },
        include: { orders: { where: { payMethod: 'WALLET' }, select: { id: true, status: true } } },
      });
      if (!session) continue;
      const refs = [h.id, ...session.orders.map((o) => o.id)];
      const sums = await tx.ledgerEntry.groupBy({
        by: ['refId', 'account'],
        where: {
          walletId: h.walletId,
          refId: { in: refs },
          type: { in: [LedgerType.SESSION_CHARGE, LedgerType.ORDER_CHARGE, LedgerType.REFUND] },
        },
        _sum: { amount: true },
      });
      const net = (refId: string, account: string) =>
        (-(
          sums.find((s) => s.refId === refId && s.account === account)?._sum.amount ?? 0n
        )).toString();
      const part = (refId: string) => ({ main: net(refId, 'MAIN'), bonus: net(refId, 'BONUS') });
      states.push({
        sessionId: h.id,
        ended: session.status !== SessionStatus.ACTIVE,
        ...part(h.id),
        pricePerMinute: session.pricePerMinute.toString(),
        orders: session.orders.map((o) => ({
          id: o.id,
          ...part(o.id),
          delivered: o.status === OrderStatus.DELIVERED,
        })),
      });
    }
    return states;
  }

  /**
   * Navbat va qatorlar bitta suratdan (REPEATABLE READ) o'qiladi: bola qator ko'rinsa, otasi ham ko'rinadi.
   * Avval mavjud qatorlar — otadan bolaga, keyin o'chirilganlari — boladan otaga.
   */
  private readBatch() {
    const alive = SYNC_ORDER.map(
      (t, i) =>
        `SELECT o."table", o."rowId", o."seq", r."${pkOf(t)}" IS NOT NULL AS alive, ${i} AS rank
         FROM "SyncOutbox" o LEFT JOIN "${t}" r ON r."${pkOf(t)}" = o."rowId" WHERE o."table" = '${t}'`,
    ).join(' UNION ALL ');
    return this.prisma.$transaction(
      async (tx) => {
        const picked = await tx.$queryRawUnsafe<
          { table: string; rowId: string; seq: string; alive: boolean }[]
        >(
          `SELECT "table", "rowId"::text AS "rowId", "seq"::text AS "seq", alive FROM (${alive}) q
           ORDER BY alive DESC, CASE WHEN alive THEN rank ELSE -rank END, q."seq" LIMIT ${BATCH_ROWS}`,
        );
        const byTable = new Map<string, { live: string[]; deleted: string[] }>();
        for (const e of picked) {
          const t = byTable.get(e.table) ?? { live: [], deleted: [] };
          (e.alive ? t.live : t.deleted).push(e.rowId);
          byTable.set(e.table, t);
        }
        const changes: SyncPushInput['changes'] = [];
        for (const [table, { live, deleted }] of byTable) {
          let rows = await readRows(tx, table, `t."${pkOf(table)}" = ANY($1::uuid[])`, live);
          // Parol, telefon va boshqa shaxsiy maydonlar glavniydan chiqmaydi
          if (table === 'User') rows = rows.map((u) => ({ id: u.id, firstName: u.firstName }));
          changes.push({ table, rows, deleted });
        }
        const { lastBatch } = await tx.cloudLink.update({
          where: { id: 1 },
          data: { lastBatch: { increment: 1 } },
        });
        const entries = picked.map(({ table, rowId, seq }) => ({ table, rowId, seq }));
        return { batch: lastBatch, entries, changes, holds: await this.readHolds(tx, changes) };
      },
      { isolationLevel: 'RepeatableRead', timeout: 30_000 },
    );
  }

  /** O'yin rasmlari, fon va bannerlar: birma-bir, uzilsa qolganidan davom etadi. */
  private async fetchAssets(): Promise<void> {
    const link = await this.prisma.cloudLink.findUnique({ where: { id: 1 } });
    let left: GlavniyAsset[] = z.array(glavniyAssetSchema).parse(link?.pendingAssets ?? []);
    if (!link || left.length === 0) return;
    while (left.length && !this.stopped) {
      const asset = left[0]!;
      let data: Uint8Array<ArrayBuffer> | null = null;
      try {
        const res = await fetch(link.url + '/assets/' + asset.id, {
          redirect: 'error',
          signal: AbortSignal.timeout(120_000),
        });
        if (res.status >= 500) return;
        if (res.ok) data = new Uint8Array(await res.arrayBuffer());
      } catch {
        return;
      }
      left = left.slice(1);
      await this.prisma.$transaction([
        // Bulutda o'chirilgan rasm (404) tashlab ketiladi — kartada nomdan chizilgani chiqadi
        ...(data && data.length === asset.size
          ? [
              this.prisma.clubAsset.createMany({
                data: { ...asset, clubId: link.clubId, data },
                skipDuplicates: true,
              }),
            ]
          : []),
        this.prisma.cloudLink.update({ where: { id: 1 }, data: { pendingAssets: left } }),
      ]);
    }
    this.realtime.toClubAgents(link.clubId, ServerToAgentEvent.CatalogUpdated);
  }

  private async installLicense(key: string | null): Promise<void> {
    if (!key) return;
    try {
      await this.local.install(key);
    } catch (e) {
      this.logger.warn("Bulut bergan litsenziya o'rnatilmadi: " + (e as Error).message);
    }
  }

  private get key(): Buffer {
    return createHash('sha256')
      .update('cloud-link:' + this.config.get('JWT_SECRET', { infer: true }))
      .digest();
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join(':');
  }

  private decrypt(stored: string): string {
    const [iv, tag, ct] = stored.split(':').map((s) => Buffer.from(s, 'base64'));
    const d = createDecipheriv('aes-256-gcm', this.key, iv!);
    d.setAuthTag(tag!);
    return Buffer.concat([d.update(ct!), d.final()]).toString('utf8');
  }
}
