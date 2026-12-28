import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import type { CloudLinkStatus, SyncPushInput } from '@clubpass/shared';
import Redis from 'ioredis';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { BillingService } from '../src/billing/billing.service';
import { CloudLinkService } from '../src/glavniy/cloud-link.service';
import { CloudRelayService } from '../src/glavniy/cloud-relay.service';
import { RemoteSessionsService } from '../src/glavniy/remote-sessions.service';
import { SYNC_ORDER } from '../src/glavniy/sync-tables';
import { ClockService, REDIS } from '../src/infra/infra.module';
import { LICENSE_PUBLIC_KEY } from '../src/local/local.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { buildInitData, createClubWithStaff } from './factories';
import { testDatabaseUrls } from './test-env';

const pair = generateKeyPairSync('ed25519');
const PRIVATE = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const MIN = 60_000;

class FakeClock extends ClockService {
  offset = 0;
  override now(): Date {
    return new Date(Date.now() + this.offset);
  }
}

interface Server {
  app: INestApplication;
  prisma: PrismaService;
  http: ReturnType<typeof request>;
  url: string;
}

/** Ikkita haqiqiy server, ikki alohida baza: "bulut" va klubdagi glavniy. */
describe('Glavniy ↔ bulut (e2e)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'clubpass-glavniy-'));
  const clock = new FakeClock();
  const realFetch = globalThis.fetch;
  const agents: FakeAgent[] = [];
  let cloud: Server;
  let glavniy: Server;
  let link: CloudLinkService;
  let glavniyUrl: string;

  async function start(env: Record<string, unknown>, dbUrl?: string): Promise<Server> {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(LICENSE_PUBLIC_KEY)
      .useValue(PUBLIC);
    if (dbUrl) {
      const redis = new URL(process.env.REDIS_URL!);
      redis.pathname = '/2';
      const client = new PrismaClient({ datasourceUrl: dbUrl });
      builder
        .overrideProvider(PrismaService)
        .useValue(client)
        .overrideProvider(REDIS)
        .useFactory({ factory: () => new Redis(redis.toString()) });
    }
    const app = (await builder.compile()).createNestApplication();
    setupApp(app);
    const config = app.get(ConfigService);
    for (const [k, v] of Object.entries(env)) config.set(k, v);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return {
      app,
      prisma: app.get(PrismaService),
      http: request(app.getHttpServer()),
      url: 'http://127.0.0.1:' + port,
    };
  }

  beforeAll(async () => {
    glavniyUrl = testDatabaseUrls().testUrl.replace(/(\/[a-z0-9_]+)(\?|$)/, '$1_glavniy$2');
    const admin = new PrismaClient();
    await admin
      .$executeRawUnsafe(`CREATE DATABASE "${new URL(glavniyUrl).pathname.slice(1)}"`)
      .catch((e: unknown) => {
        if (!/42P04|already exists/.test(String(e))) throw e;
      });
    await admin.$disconnect();
    execFileSync(path.resolve(__dirname, '../node_modules/.bin/prisma'), ['migrate', 'deploy'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: glavniyUrl },
      stdio: 'pipe',
    });
    writeFileSync(path.join(dir, 'key.pem'), PRIVATE);
    cloud = await start({
      OFFLINE_MODE: false,
      LICENSE_PRIVATE_KEY_FILE: path.join(dir, 'key.pem'),
    });
  });

  let n = 0;
  /** Bo'sh glavniy (har testda yangi server kodi va toza baza) */
  async function freshGlavniy(): Promise<void> {
    await glavniy?.app.close();
    // Almashtirilgan mijozni Nest o‘zi uzmaydi
    await glavniy?.prisma.$disconnect();
    const db = new PrismaClient({ datasourceUrl: glavniyUrl });
    await db.$executeRawUnsafe('TRUNCATE "Club", "User", "CloudLink", "SyncOutbox" CASCADE');
    await db.$disconnect();
    glavniy = await start(
      { OFFLINE_MODE: true, LOCAL_DATA_DIR: path.join(dir, 'g' + ++n) },
      glavniyUrl,
    );
    link = glavniy.app.get(CloudLinkService);
  }

  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const a of agents.splice(0)) a.disconnect();
  });

  afterAll(async () => {
    await cloud?.prisma.session.updateMany({
      where: { status: 'ACTIVE' },
      data: { status: 'FORCE_ENDED' },
    });
    await glavniy?.app.close();
    // Almashtirilgan mijozni Nest o‘zi uzmaydi
    await glavniy?.prisma.$disconnect();
    await cloud?.app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function login(s: Server, l: string, password: string) {
    const res = await s.http.post('/auth/admin/login').send({ login: l, password }).expect(200);
    return { Authorization: 'Bearer ' + (res.body.accessToken as string) };
  }

  /** Bulutdagi tayyor klub: zona, tarif, PC, menyu (combo bilan), o'yin rasmi */
  async function cloudClub() {
    const owner = await createClubWithStaff(cloud.prisma, 'OWNER');
    const clubId = owner.club.id;
    const db = cloud.prisma;
    const zone = await db.zone.create({ data: { clubId, name: 'VIP' } });
    const tariff = await db.tariff.create({
      data: { zoneId: zone.id, name: 'Kun', pricePerHour: 600_000n },
    });
    const pc = await db.pc.create({
      data: { clubId, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(randomUUID()) },
    });
    const cat = await db.menuCategory.create({ data: { clubId, name: 'Ichimlik' } });
    const [cola, chips] = await Promise.all(
      ['Cola', 'Chips'].map((name) =>
        db.menuItem.create({
          data: { clubId, categoryId: cat.id, name, price: 1_000_000n, stock: 10 },
        }),
      ),
    );
    const combo = await db.menuItem.create({
      data: {
        clubId,
        categoryId: cat.id,
        name: 'Set',
        price: 1_800_000n,
        components: {
          create: [
            { itemId: cola!.id, qty: 1 },
            { itemId: chips!.id, qty: 1 },
          ],
        },
      },
    });
    const data = randomBytes(2000);
    const asset = await db.clubAsset.create({
      data: { clubId, kind: 'GAME_ICON', mime: 'image/png', size: data.length, data },
    });
    await db.game.create({
      data: { clubId, name: 'CS2', exePath: 'C:\\cs2.exe', iconUrl: 'asset:' + asset.id },
    });
    return {
      ...owner,
      clubId,
      base: '/clubs/' + clubId,
      auth: await login(cloud, owner.login, owner.password),
      zone,
      tariff,
      pc,
      cola: cola!,
      combo,
      asset,
    };
  }
  type Ctx = Awaited<ReturnType<typeof cloudClub>>;

  const code = async (c: Ctx) =>
    (
      await cloud.http
        .post(c.base + '/glavniy/link-code')
        .set(c.auth)
        .expect(201)
    ).body.code as string;

  /** Bog'langan glavniy: ochiq smena va ulangan kompyuter bilan */
  async function linked() {
    const c = await cloudClub();
    await freshGlavniy();
    await glavniy.http
      .post('/local/cloud/link')
      .send({ code: await code(c), url: cloud.url })
      .expect(200);
    const auth = await login(glavniy, c.login, c.password);
    await glavniy.http
      .post(c.base + '/shifts')
      .set(auth)
      .send({ openingCash: '5000000' })
      .expect(201);
    const agentKey = 'agent-' + randomUUID();
    await glavniy.prisma.pc.update({
      where: { id: c.pc.id },
      data: { agentKeyHash: hashAgentKey(agentKey) },
    });
    const agent = new FakeAgent({ serverUrl: glavniy.url, agentKey, timers: false });
    agents.push(agent);
    await agent.connect();
    await expect
      .poll(async () => (await glavniy.prisma.pc.findUnique({ where: { id: c.pc.id } }))?.status)
      .toBe('IDLE');
    return { c, auth, agent };
  }

  const cash = (c: Ctx, auth: Record<string, string>, minutes = 60) =>
    glavniy.http
      .post(`${c.base}/pcs/${c.pc.id}/cash-session`)
      .set(auth)
      .send({ prepaidMinutes: minutes })
      .expect(201);
  const end = (c: Ctx, auth: Record<string, string>) =>
    glavniy.http.post(`${c.base}/pcs/${c.pc.id}/session/end`).set(auth).send({});

  /** Sinxron jadvallarning ikki tomondagi to'liq nusxasi bir xilmi (ataylab yuborilmaydigan ustunlarsiz) */
  async function expectSame(table: string, skip: string[] = []) {
    const read = async (s: Server) => {
      const rows = await s.prisma.$queryRawUnsafe<{ r: Record<string, unknown> }[]>(
        `SELECT to_jsonb(t) - $1::text[] AS r FROM "${table}" t WHERE "clubId" = $2::uuid ORDER BY t."id"`,
        skip,
        (await glavniy.prisma.club.findFirstOrThrow()).id,
      );
      return rows.map((x) => x.r);
    };
    const local = await read(glavniy);
    expect(await read(cloud), table).toEqual(local);
    return local.length;
  }

  it('triggerlar va sinxron jadvallar ro‘yxati bir xil', async () => {
    const rows = await cloud.prisma.$queryRaw<{ t: string }[]>`
      SELECT DISTINCT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
      WHERE g.tgname = 'sync_enqueue'`;
    expect(rows.map((r) => r.t).sort()).toEqual([...SYNC_ORDER].sort());
  });

  it('kod: faqat egasi oladi; bulutda ochiq ish bo‘lsa — rad', async () => {
    const c = await cloudClub();
    const cashier = await createClubWithStaff(cloud.prisma, 'CASHIER');
    const cashierAuth = await login(cloud, cashier.login, cashier.password);
    await cloud.http
      .post(`/clubs/${cashier.club.id}/glavniy/link-code`)
      .set(cashierAuth)
      .expect(403);
    await cloud.http
      .post(c.base + '/glavniy/link-code')
      .set(cashierAuth)
      .expect(403);

    await cloud.prisma.cashShift.create({
      data: { clubId: c.clubId, openedById: c.user.id, openingCash: 0n },
    });
    const busy = await cloud.http
      .post(c.base + '/glavniy/link-code')
      .set(c.auth)
      .expect(409);
    expect(busy.body.code).toBe('GLAVNIY_CLUB_BUSY');
    await cloud.prisma.cashShift.updateMany({
      where: { clubId: c.clubId },
      data: { closedAt: new Date() },
    });

    // Yangi kod eskisini bekor qiladi, noto'g'ri kod — 410, bulutning o'zi glavniy bo'lolmaydi
    const old = await code(c);
    await code(c);
    const claim = { serverId: 'X', computerName: null, clubId: null };
    await cloud.http
      .post('/glavniy/claim')
      .send({ ...claim, code: old })
      .expect(410);
    await cloud.http.post('/local/cloud/link').send({ code: old, url: cloud.url }).expect(404);
    await cloud.http
      .post('/glavniy/sync')
      .set('x-glavniy-secret', 'gls_yolgon')
      .send({ batch: 1, changes: [], licenseUntil: null })
      .expect(401);
  });

  it('ko‘chirish: sozlamalar, xodim paroli va rasmlar keladi, sirlar kelmaydi; bulut faqat ko‘radi', async () => {
    const c = await cloudClub();
    await cloud.prisma.user.update({
      where: { id: c.user.id },
      data: { totpSecret: 'sir', isSuperAdmin: true },
    });
    await freshGlavniy();
    const linkCode = await code(c);
    await glavniy.http
      .post('/local/cloud/link')
      .send({ code: linkCode, url: 'http://example.com' })
      .expect(400);
    const res = await glavniy.http
      .post('/local/cloud/link')
      .send({ code: linkCode.toLowerCase(), url: cloud.url })
      .expect(200);
    expect(res.body).toMatchObject({ linked: true, revoked: false, pending: 0 });

    const db = glavniy.prisma;
    const user = await db.user.findUniqueOrThrow({ where: { id: c.user.id } });
    expect(user).toMatchObject({ login: c.login, totpSecret: null, isSuperAdmin: false });
    const pc = await db.pc.findUniqueOrThrow({ where: { id: c.pc.id } });
    expect(pc).toMatchObject({ number: 1, agentKeyHash: null });
    expect((await db.tariff.findFirstOrThrow()).pricePerHour).toBe(600_000n);
    expect(await db.comboComponent.count()).toBe(2);
    // Litsenziya o'zi o'rnatildi — klub faol
    expect((await db.club.findFirstOrThrow()).status).toBe('ACTIVE');
    expect((await glavniy.http.get('/local/status')).body.license.state).toBe('VALID');
    const stored = await db.cloudLink.findUniqueOrThrow({ where: { id: 1 } });
    expect(stored.secret).not.toContain('gls_');

    await link.sync();
    const asset = await db.clubAsset.findUniqueOrThrow({ where: { id: c.asset.id } });
    expect(Buffer.from(asset.data).equals(Buffer.from(c.asset.data))).toBe(true);

    // Ikkinchi marta ulab bo'lmaydi
    await glavniy.http
      .post('/local/cloud/link')
      .send({ code: await code(c), url: cloud.url })
      .expect(409);

    // Bulut paneli: o'qish mumkin, o'zgartirish — yo'q
    await cloud.http
      .get(c.base + '/pcs')
      .set(c.auth)
      .expect(200);
    const denied = await cloud.http
      .post(c.base + '/zones')
      .set(c.auth)
      .send({ name: 'Yangi' })
      .expect(403);
    expect(denied.body.code).toBe('GLAVNIY_MANAGED');
    // Faqat bulutda yashaydigan bo'limlar ochiq qoladi
    await cloud.http
      .put(c.base + '/listing')
      .set(c.auth)
      .send({ description: 'Zo‘r klub' })
      .expect(200);
    // Kompyuter bulutga ulanolmaydi
    const key = 'agent-' + randomUUID();
    await cloud.prisma.pc.update({
      where: { id: c.pc.id },
      data: { agentKeyHash: hashAgentKey(key) },
    });
    const agent = new FakeAgent({ serverUrl: cloud.url, agentKey: key, timers: false });
    agents.push(agent);
    await agent.connect().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 300));
    expect((await cloud.prisma.pc.findUniqueOrThrow({ where: { id: c.pc.id } })).status).toBe(
      'OFFLINE',
    );
  });

  it('internetsiz ish kuni: hammasi navbatda turadi, internet kelganda bir martadan yoziladi', async () => {
    const { c, auth, agent } = await linked();
    const billing = glavniy.app.get(BillingService);
    await link.sync();
    expect(await link.status()).toMatchObject({ pending: 0, lastError: null });

    // --- Internet uzildi
    globalThis.fetch = () => Promise.reject(new TypeError('fetch failed'));
    await cash(c, auth, 5);
    for (let i = 0; i < 3; i++) {
      clock.offset += MIN;
      await billing.processDue();
    }
    const order = await agent.order({
      payMethod: 'CASH',
      items: [
        { menuItemId: c.cola.id, qty: 2 },
        { menuItemId: c.combo.id, qty: 1 },
      ],
    });
    expect(order).toMatchObject({ ok: true });
    await end(c, auth).expect((r) => expect(r.status).toBeLessThan(300));
    await glavniy.http
      .post(c.base + '/shifts/current/withdraw')
      .set(auth)
      .send({ amount: '100000', reason: 'Bank uchun' })
      .expect(201);
    const staff = { login: 'yangi-' + randomUUID().slice(0, 6), password: 'kassir-parol-1' };
    await glavniy.http
      .post(c.base + '/staff')
      .set(auth)
      .send({ ...staff, firstName: 'Ali', role: 'CASHIER' })
      .expect(201);
    await link.sync();
    const offline = await link.status();
    expect(offline.pending).toBeGreaterThan(8);
    expect(offline.lastError).toContain('Internet');
    expect(await cloud.prisma.session.count({ where: { clubId: c.clubId } })).toBe(0);

    // --- Internet keldi, lekin birinchi javob yo'lda yo'qoldi: bulut yozdi, glavniy bilmaydi
    let lost = 0;
    globalThis.fetch = async (...args) => {
      const res = await realFetch(...args);
      if (String(args[0]).endsWith('/glavniy/sync') && lost++ === 0) {
        await res.arrayBuffer();
        throw new TypeError('terminated');
      }
      return res;
    };
    await link.sync();
    expect(await cloud.prisma.session.count({ where: { clubId: c.clubId } })).toBe(1);
    expect((await link.status()).pending).toBe(offline.pending);
    await link.sync();
    expect(await link.status()).toMatchObject({ pending: 0, lastError: null });

    expect(await expectSame('Session', ['warnedAt'])).toBe(1);
    expect(await expectSame('Order')).toBe(1);
    expect(await expectSame('CashShift')).toBe(1);
    expect(await expectSame('CashMovement')).toBe(1);
    expect(await expectSame('StockMovement')).toBeGreaterThan(0);
    expect(await expectSame('MenuItem', ['photoUrl'])).toBe(3);
    const s = await cloud.prisma.session.findFirstOrThrow({ where: { clubId: c.clubId } });
    expect(s.totalCharged).toBeGreaterThan(0n);

    // Kassa hisoboti ikki tomonda bir xil
    const report = async (srv: Server, a: Record<string, string>) => {
      const shift = await srv.prisma.cashShift.findFirstOrThrow({ where: { clubId: c.clubId } });
      return (await srv.http.get(`${c.base}/shifts/${shift.id}/report`).set(a).expect(200)).body;
    };
    expect(await report(cloud, c.auth)).toEqual(await report(glavniy, auth));

    // Yangi xodim bulutda ko'rinadi, lekin login/paroli yo'q
    const ali = await cloud.prisma.staff.findFirstOrThrow({
      where: { clubId: c.clubId, role: 'CASHIER' },
      include: { user: true },
    });
    expect(ali.user).toMatchObject({ firstName: 'Ali', login: null, passwordHash: null });
    await cloud.http.post('/auth/admin/login').send(staff).expect(401);
  });

  it('ochiq sessiyaga bulut billingi tegmaydi; yopilgach yakuniy holat keladi', async () => {
    const { c, auth } = await linked();
    await cash(c, auth, 60);
    await link.sync();
    const read = () => cloud.prisma.session.findFirstOrThrow({ where: { clubId: c.clubId } });
    const before = await read();
    expect(before.status).toBe('ACTIVE');
    clock.offset += 10 * MIN;
    await cloud.app.get(BillingService).processDue();
    expect(await read()).toEqual(before);
    await end(c, auth);
    await link.sync();
    expect((await read()).status).not.toBe('ACTIVE');
    expect(await expectSame('Session', ['warnedAt'])).toBe(1);
  });

  it('yuborish paytida o‘zgargan yozuv yo‘qolmaydi', async () => {
    const { c, auth } = await linked();
    await link.sync();
    await glavniy.prisma.zone.update({ where: { id: c.zone.id }, data: { name: 'A' } });
    let raced = false;
    globalThis.fetch = async (...args) => {
      const res = await realFetch(...args);
      if (!raced && String(args[0]).endsWith('/glavniy/sync')) {
        raced = true;
        // Bulut "A"ni oldi, javob kelguncha kassir yana o'zgartirdi
        await glavniy.http
          .patch(`${c.base}/zones/${c.zone.id}`)
          .set(auth)
          .send({ name: 'B' })
          .expect(200);
      }
      return res;
    };
    await link.sync();
    expect((await cloud.prisma.zone.findUniqueOrThrow({ where: { id: c.zone.id } })).name).toBe(
      'B',
    );
    expect((await link.status()).pending).toBe(0);
  });

  it('o‘chirish va raqam almashtirish; bulutda tarixi bor kompyuter yashiriladi', async () => {
    const c = await cloudClub();
    const db = cloud.prisma;
    const [pc2, pc3] = await Promise.all(
      [2, 3].map((number) =>
        db.pc.create({ data: { clubId: c.clubId, zoneId: c.zone.id, number } }),
      ),
    );
    // PC 3 da bulutda eski sessiya bor
    const shift = await db.cashShift.create({
      data: { clubId: c.clubId, openedById: c.user.id, openingCash: 0n, closedAt: new Date() },
    });
    const old = await db.session.create({
      data: {
        clubId: c.clubId,
        pcId: pc3!.id,
        payMode: 'CASH',
        openedById: c.user.id,
        shiftId: shift.id,
        status: 'ENDED',
        pricePerMinute: 1n,
        paidUntil: new Date(),
        endedAt: new Date(),
      },
    });
    await freshGlavniy();
    await glavniy.http
      .post('/local/cloud/link')
      .send({ code: await code(c), url: cloud.url })
      .expect(200);
    const g = glavniy.prisma;
    expect(await g.session.count()).toBe(0); // tarix ko'chmaydi
    // 1 ↔ 2 almashdi, 3 o'chirildi, yangi 3 qo'shildi, zona nomlari almashdi
    await g.pc.update({ where: { id: c.pc.id }, data: { number: 99 } });
    await g.pc.update({ where: { id: pc2!.id }, data: { number: 1 } });
    await g.pc.update({ where: { id: c.pc.id }, data: { number: 2 } });
    await g.pc.delete({ where: { id: pc3!.id } });
    const fresh = await g.pc.create({ data: { clubId: c.clubId, zoneId: c.zone.id, number: 3 } });
    await g.zone.update({ where: { id: c.zone.id }, data: { name: 'Eski VIP' } });
    await g.zone.create({ data: { clubId: c.clubId, name: 'VIP' } });
    // Combo tarkibi qayta yozildi (yangi ID'lar)
    await g.comboComponent.deleteMany({});
    await g.comboComponent.create({ data: { comboId: c.combo.id, itemId: c.cola.id, qty: 3 } });
    // Ma'lumotlar qisqa vaqtli zonasi: ichidagi tarif bilan o'chirildi
    const tmp = await g.zone.create({ data: { clubId: c.clubId, name: 'Vaqtincha' } });
    await link.sync();
    await g.zone.delete({ where: { id: tmp.id } });
    await link.sync();
    expect(await link.status()).toMatchObject({ pending: 0, lastError: null });

    const pcs = (
      await cloud.http
        .get(c.base + '/pcs')
        .set(c.auth)
        .expect(200)
    ).body as {
      id: string;
      number: number;
    }[];
    expect(pcs.map((p) => [p.number, p.id])).toEqual([
      [1, pc2!.id],
      [2, c.pc.id],
      [3, fresh.id],
    ]);
    expect(await db.session.findUnique({ where: { id: old.id } })).not.toBeNull();
    expect(await db.pc.findUniqueOrThrow({ where: { id: pc3!.id } })).toMatchObject({
      number: 3,
      archivedAt: expect.any(Date) as Date,
    });
    // Glavniyda arxivlangan kompyuter bulutda ham yashiriladi, raqamini yangisi oladi
    await g.pc.update({ where: { id: fresh.id }, data: { archivedAt: new Date() } });
    const third = await g.pc.create({ data: { clubId: c.clubId, zoneId: c.zone.id, number: 3 } });
    await link.sync();
    expect(await link.status()).toMatchObject({ pending: 0, lastError: null });
    const live = await db.pc.findMany({ where: { clubId: c.clubId, number: 3, archivedAt: null } });
    expect(live.map((p) => p.id)).toEqual([third.id]);
    expect(
      (await db.zone.findMany({ where: { clubId: c.clubId } })).map((z) => z.name).sort(),
    ).toEqual(['Eski VIP', 'VIP']);
    expect(
      (await db.comboComponent.findMany({ where: { comboId: c.combo.id } })).map((x) => x.qty),
    ).toEqual([3]);
  });

  it('katta navbat bir necha to‘plamda to‘liq ketadi', async () => {
    const { c } = await linked();
    await glavniy.prisma.menuItem.createMany({
      data: Array.from({ length: 450 }, (_, i) => ({
        clubId: c.clubId,
        categoryId: c.cola.categoryId,
        name: 'M' + i,
        price: 100n,
        stock: 5,
      })),
    });
    await glavniy.prisma.$executeRaw`
      INSERT INTO "StockMovement" ("id", "clubId", "menuItemId", "delta", "reason", "stockAfter")
      SELECT gen_random_uuid(), "clubId", "id", 5, 'RECEIPT', 5 FROM "MenuItem"`;
    await link.sync();
    expect((await link.status()).pending).toBe(0);
    expect(await expectSame('MenuItem', ['photoUrl'])).toBe(453);
    expect(await expectSame('StockMovement')).toBe(453);
  });

  describe('begona ma‘lumotdan himoya', () => {
    /** Kalitni ushlab, bulutga qo'lda to'plam yuboradi */
    async function raw() {
      const { c } = await linked();
      let secret = '';
      let batch = 0;
      globalThis.fetch = async (...args) => {
        if (String(args[0]).endsWith('/glavniy/sync')) {
          secret = (args[1]!.headers as Record<string, string>)['x-glavniy-secret']!;
          batch = (JSON.parse(args[1]!.body as string) as SyncPushInput).batch;
        }
        return realFetch(...args);
      };
      await link.sync();
      const push = (changes: SyncPushInput['changes'], b = ++batch) =>
        cloud.http
          .post('/glavniy/sync')
          .set('x-glavniy-secret', secret)
          .send({ batch: b, changes, licenseUntil: null });
      return { c, push, batch: () => batch };
    }

    it('eski to‘plam, begona klub qatori va havolasi rad etiladi, hech narsa yozilmaydi', async () => {
      const { c, push, batch } = await raw();
      const other = await cloudClub();
      const stale = await push([], batch()).expect(409);
      expect(stale.body).toMatchObject({ code: 'SYNC_STALE', lastBatch: batch() });

      const zone = (id: string, name: string) => ({ id, clubId: c.clubId, name });
      const own = zone(c.zone.id, 'Tegilmasin');
      const res = await push([
        { table: 'Zone', rows: [own, zone(other.zone.id, 'Bosib olindi')], deleted: [] },
      ]).expect(400);
      expect(res.body.code).toBe('SYNC_REJECTED');
      await push([
        {
          table: 'Tariff',
          rows: [{ id: randomUUID(), zoneId: other.zone.id, name: 'X', pricePerHour: 1 }],
          deleted: [],
        },
      ]).expect(400);
      // Begona qatorni o'chirish — jim e'tiborsiz
      await push([{ table: 'Pc', rows: [], deleted: [other.pc.id] }]).expect(200);
      expect(await cloud.prisma.pc.count({ where: { id: other.pc.id } })).toBe(1);
      const names = await cloud.prisma.zone.findMany({
        where: { id: { in: [c.zone.id, other.zone.id] } },
      });
      expect(names.map((z) => z.name)).toEqual(['VIP', 'VIP']);
    });

    it('mavjud hisobga tegilmaydi va begona odam xodim qilinmaydi', async () => {
      const { c, push } = await raw();
      const other = await cloudClub();
      await push([
        {
          table: 'User',
          rows: [
            { id: other.user.id, firstName: 'Buzildi', isSuperAdmin: true },
            { id: c.user.id, firstName: 'Buzildi', passwordHash: 'x' },
          ],
          deleted: [],
        },
        {
          table: 'Staff',
          rows: [
            { id: randomUUID(), clubId: c.clubId, userId: other.user.id, role: 'ADMIN' },
            { id: randomUUID(), clubId: c.clubId, userId: c.user.id, role: 'CASHIER' },
          ],
          deleted: [],
        },
      ]).expect(200);
      const staff = await cloud.prisma.staff.findMany({ where: { clubId: c.clubId } });
      expect(staff.map((s) => [s.userId, s.role])).toEqual([[c.user.id, 'OWNER']]);
      const users = await cloud.prisma.user.findMany({
        where: { id: { in: [other.user.id, c.user.id] } },
      });
      expect(users.every((u) => u.firstName !== 'Buzildi' && !u.isSuperAdmin)).toBe(true);
    });
  });

  it('uzish: bulut yana boshqaradi, glavniy to‘xtaydi, yozuvlari saqlanadi va qayta ulashda ketadi', async () => {
    const { c, auth } = await linked();
    await cash(c, auth);
    await link.sync();
    await cloud.http
      .delete(c.base + '/glavniy')
      .set(c.auth)
      .expect(200);
    const mirrored = await cloud.prisma.session.findFirstOrThrow({ where: { clubId: c.clubId } });
    expect(mirrored.status).toBe('ENDED');
    await cloud.http
      .patch(`${c.base}/zones/${c.zone.id}`)
      .set(c.auth)
      .send({ name: 'Bulutda' })
      .expect(200);

    await end(c, auth);
    await link.sync();
    const stopped = (
      await glavniy.http
        .get(c.base + '/cloud-link')
        .set(auth)
        .expect(200)
    ).body as CloudLinkStatus;
    expect(stopped.revoked).toBe(true);
    expect(stopped.pending).toBeGreaterThan(0);

    // Bulutda smena ochiq qolgan (nusxa) — avval yopiladi, keyin qayta ulanadi
    await cloud.prisma.cashShift.updateMany({
      where: { clubId: c.clubId },
      data: { closedAt: new Date() },
    });
    const other = await cloudClub();
    await glavniy.http
      .post(c.base + '/cloud-link')
      .set(auth)
      .send({ code: await code(other), url: cloud.url })
      .expect(409);
    await glavniy.http
      .post(c.base + '/cloud-link')
      .set(auth)
      .send({ code: await code(c), url: cloud.url })
      .expect(200);
    await link.sync();
    expect(await link.status()).toMatchObject({ pending: 0, revoked: false, lastError: null });
    expect(await expectSame('Session', ['warnedAt'])).toBe(1);
    expect(await expectSame('CashShift')).toBe(1);
    expect(await expectSame('Zone')).toBe(1);
  });

  it('shu serverning o‘zida ochilgan klub bulutga ulanmaydi', async () => {
    await freshGlavniy();
    const local = await createClubWithStaff(glavniy.prisma, 'OWNER');
    const c = await cloudClub();
    const body = { code: await code(c), url: cloud.url };
    const open = await glavniy.http.post('/local/cloud/link').send(body).expect(409);
    expect(open.body.code).toBe('GLAVNIY_NOT_EMPTY');
    const auth = await login(glavniy, local.login, local.password);
    const res = await glavniy.http.post(`/clubs/${local.club.id}/cloud-link`).set(auth).send(body);
    expect([403, 409]).toContain(res.status);
    expect(await glavniy.prisma.syncOutbox.count()).toBe(0);
  });

  describe('hamyon va QR', () => {
    const MINUTE = 10_000n; // 600 000 tiyin/soat
    const offline = () => {
      globalThis.fetch = () => Promise.reject(new TypeError('fetch failed'));
    };
    const online = () => {
      globalThis.fetch = realFetch;
    };
    const relay = () => glavniy.app.get(CloudRelayService);
    const remote = () => cloud.app.get(RemoteSessionsService);
    const tick = async (minutes: number) => {
      for (let i = 0; i < minutes; i++) {
        clock.offset += MIN;
        await glavniy.app.get(BillingService).processDue();
      }
    };

    /** Aloqadagi glavniy, faol klub va puli bor mijoz */
    async function ready(balance: bigint, bonus = 0n) {
      const ctx = await linked();
      await cloud.prisma.club.update({
        where: { id: ctx.c.clubId },
        data: { status: 'ACTIVE', walletFundingBalance: 100_000_000n, commissionBps: 1000 },
      });
      await glavniy.prisma.club.updateMany({ data: { status: 'ACTIVE' } });
      relay().start();
      await expect.poll(() => link.online, { timeout: 5000 }).toBe(true);
      const customer = await newCustomer(balance, bonus);
      return { ...ctx, ...customer };
    }

    async function newCustomer(balance: bigint, bonus = 0n) {
      const tgId = randomInt(1, 2 ** 47);
      const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Vali' }) };
      await cloud.http.get('/me').set(tma).expect(200);
      const user = await cloud.prisma.user.findUniqueOrThrow({
        where: { telegramId: BigInt(tgId) },
      });
      await cloud.prisma.wallet.update({
        where: { userId: user.id },
        data: { balance, bonusBalance: bonus },
      });
      return { user, tma };
    }

    const me = async (tma: Record<string, string>) =>
      (await cloud.http.get('/me').set(tma).expect(200)).body as {
        balance: string;
        bonusBalance: string;
        held: string;
      };

    /** Ekrandagi QR'ni skanerlaydi */
    async function scan(agent: FakeAgent, tma: Record<string, string>, body = {}) {
      await expect.poll(() => agent.qr, { timeout: 5000 }).toBeTruthy();
      const { token } = agent.qr!;
      const preview = await cloud.http
        .get('/sessions/qr/' + token)
        .set(tma)
        .expect(200);
      const start = await cloud.http
        .post('/sessions/start')
        .set(tma)
        .send({ token, ...body });
      return { preview: preview.body as { canStart: boolean }, start };
    }

    /** Ledger yig'indisi har doim balansga teng bo'lishi kerak */
    async function ledgerMatches(s: Server, userId: string, initial: bigint) {
      const w = await s.prisma.wallet.findUniqueOrThrow({ where: { userId } });
      const sum = await s.prisma.ledgerEntry.aggregate({
        where: { walletId: w.id },
        _sum: { amount: true },
      });
      expect(initial + (sum._sum.amount ?? 0n)).toBe(w.balance + w.bonusBalance);
    }

    it('QR bilan ochiladi, daqiqalar ushlangan puldan ketadi, yopilganda qolgani qaytadi', async () => {
      const { c, agent, user, tma } = await ready(5_000_000n, 30_000n);
      await cloud.prisma.club.update({ where: { id: c.clubId }, data: { cashbackBps: 0 } });
      await glavniy.prisma.club.updateMany({ data: { cashbackBps: 1000 } });
      const { preview, start } = await scan(agent, tma);
      expect(preview.canStart).toBe(true);
      expect(start.status).toBe(201);
      await expect.poll(() => agent.sessionId, { timeout: 5000 }).toBe(start.body.id);

      // 3 soat: 180 daqiqa, avval bonus
      const hold = await cloud.prisma.walletHold.findUniqueOrThrow({
        where: { id: start.body.id as string },
      });
      expect(hold).toMatchObject({ status: 'ACTIVE', bonus: 30_000n, main: 1_770_000n });
      expect(await me(tma)).toMatchObject({ balance: '3230000', bonusBalance: '0' });
      const active = await cloud.http.get('/me/session').set(tma);
      expect(active.body.session?.id).toBe(start.body.id);

      await tick(9);
      const order = await agent.order({
        payMethod: 'WALLET',
        items: [{ menuItemId: c.cola.id, qty: 1 }],
      });
      expect(order).toMatchObject({ ok: true });
      await cloud.http
        .post(`/sessions/${start.body.id as string}/end`)
        .set(tma)
        .expect(200);
      const played = await glavniy.prisma.session.findFirstOrThrow({});
      expect(played.status).toBe('ENDED');
      await link.sync();

      // Keshbek 10% — faqat asosiy hisobdan ketgan o'yin puliga (30 000 bonusdan edi)
      const cashback = (played.totalCharged - 30_000n) / 10n;
      const spent = played.totalCharged + 1_000_000n - cashback;
      const after = await me(tma);
      expect(after.held).toBe('0');
      const w = await cloud.prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
      expect(w.balance + w.bonusBalance).toBe(5_030_000n - spent);
      await ledgerMatches(cloud, user.id, 5_030_000n);
      const mirror = await cloud.prisma.session.findUniqueOrThrow({ where: { id: played.id } });
      expect(mirror).toMatchObject({
        userId: user.id,
        payMode: 'WALLET',
        status: 'ENDED',
        totalCharged: played.totalCharged,
      });
      // Komissiya faqat asosiy hisobdan o'yin puliga
      const charge = await cloud.prisma.ledgerEntry.findFirstOrThrow({
        where: { refId: played.id, type: 'SESSION_CHARGE', account: 'MAIN' },
      });
      expect(charge.commissionTiyin).toBe(-charge.amount / 10n);

      // Bekor qilingan buyurtma puli mijozga qaytadi va glavniyda qolmaydi
      const o = await glavniy.prisma.order.findFirstOrThrow({});
      const auth = await login(glavniy, c.login, c.password);
      await glavniy.http
        .post(`${c.base}/orders/${o.id}/action`)
        .set(auth)
        .send({ action: 'cancel', reason: 'Tugab qoldi' })
        .expect((r) => expect(r.status, JSON.stringify(r.body)).toBeLessThan(300));
      await link.sync();
      const back = await cloud.prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
      expect(back.balance + back.bonusBalance).toBe(5_030_000n - played.totalCharged + cashback);
      await ledgerMatches(cloud, user.id, 5_030_000n);
      await link.sync();
      expect((await link.status()).pending).toBe(0);
    });

    it('internet uzilsa o‘yin ushlangan pul tugaguncha davom etadi; keyin bir martadan yoziladi', async () => {
      const { agent, user, tma } = await ready(200_000n);
      const { start } = await scan(agent, tma);
      expect(start.status).toBe(201);
      const id = start.body.id as string;
      offline();
      await tick(10);
      expect((await glavniy.prisma.session.findFirstOrThrow({})).status).toBe('ACTIVE');
      // Telefondan yakunlash yoki yangi sessiya ochish mumkin emas
      await tick(12);
      const local = await glavniy.prisma.session.findFirstOrThrow({});
      expect(local.status).toBe('ENDED');
      expect(local.totalCharged).toBe(200_000n);
      expect((await cloud.prisma.walletHold.findUniqueOrThrow({ where: { id } })).status).toBe(
        'ACTIVE',
      );
      online();
      await link.sync();
      await link.sync();
      expect((await cloud.prisma.walletHold.findUniqueOrThrow({ where: { id } })).status).toBe(
        'SETTLED',
      );
      expect((await me(tma)).balance).toBe('0');
      await ledgerMatches(cloud, user.id, 200_000n);
    });

    it('internet bor paytida to‘ldirilgan pul sessiyaga qo‘shiladi', async () => {
      const { agent, user, tma } = await ready(200_000n);
      const { start } = await scan(agent, tma);
      const id = start.body.id as string;
      await tick(5);
      await cloud.prisma.wallet.update({
        where: { userId: user.id },
        data: { balance: { increment: 3_000_000n } },
      });
      await link.sync();
      const [there, here] = await Promise.all(
        [cloud, glavniy].map((s) => s.prisma.walletHold.findUniqueOrThrow({ where: { id } })),
      );
      expect(there!.main).toBeGreaterThan(1_700_000n);
      expect(here!.main).toBe(there!.main);
      await tick(30);
      expect((await glavniy.prisma.session.findFirstOrThrow({})).status).toBe('ACTIVE');
      await agent.requestEnd();
      await link.sync();
      const s = await glavniy.prisma.session.findFirstOrThrow({});
      expect((await me(tma)).balance).toBe((3_200_000n - s.totalCharged).toString());
      await ledgerMatches(cloud, user.id, 3_200_000n);
    });

    it('band kompyuter: pul darhol qaytadi', async () => {
      const { c, auth, agent, user, tma } = await ready(1_000_000n);
      await expect.poll(() => agent.qr, { timeout: 5000 }).toBeTruthy();
      const { token } = agent.qr!;
      await cloud.http
        .get('/sessions/qr/' + token)
        .set(tma)
        .expect(200);
      await cash(c, auth);
      const res = await cloud.http.post('/sessions/start').set(tma).send({ token });
      expect(res.status).toBe(409);
      expect(await me(tma)).toMatchObject({ balance: '1000000', held: '0' });
      await ledgerMatches(cloud, user.id, 1_000_000n);
      await ledgerMatches(glavniy, user.id, 0n);
    });

    it('start javobi yo‘qolsa keyingi aloqada aniqlanadi', async () => {
      const { c, agent, user, tma } = await ready(1_000_000n);
      await scan(agent, tma).then(({ start }) => expect(start.status).toBe(201));
      const played = await glavniy.prisma.session.findFirstOrThrow({});
      // Javob yo'qolgandagi holat: sessiya bor, bulut hali bilmaydi
      await cloud.prisma.walletHold.update({
        where: { id: played.id },
        data: { status: 'PENDING' },
      });
      // Glavniyga umuman yetib bormagan ikkinchi mijoz
      const lost = await newCustomer(500_000n);
      const w = await cloud.prisma.wallet.findUniqueOrThrow({ where: { userId: lost.user.id } });
      const ghost = await cloud.prisma.walletHold.create({
        data: {
          id: randomUUID(),
          clubId: c.clubId,
          walletId: w.id,
          userId: lost.user.id,
          pcId: c.pc.id,
          main: 100_000n,
          bonus: 0n,
          pricePerMinute: MINUTE,
        },
      });
      remote().refreshQr(c.clubId, c.pc.id); // navbatdagi so'rovni tezlashtiradi
      const status = async (id: string) =>
        (await cloud.prisma.walletHold.findUniqueOrThrow({ where: { id } })).status;
      await expect.poll(() => status(played.id), { timeout: 8000 }).toBe('ACTIVE');
      await expect.poll(() => status(ghost.id), { timeout: 8000 }).toBe('SETTLED');
      expect((await me(lost.tma)).balance).toBe('600000');
      expect(user.id).toBeTruthy();
    });

    it('bog‘lanish uzilsa oxirgi ma’lum holat bo‘yicha hisob-kitob qilinadi', async () => {
      const { c, agent, user, tma } = await ready(1_000_000n);
      await scan(agent, tma);
      await tick(5);
      await link.sync();
      const known = await glavniy.prisma.session.findFirstOrThrow({});
      await cloud.http
        .delete(c.base + '/glavniy')
        .set(c.auth)
        .expect(200);
      expect(await me(tma)).toMatchObject({
        balance: (1_000_000n - known.totalCharged).toString(),
        held: '0',
      });
      await ledgerMatches(cloud, user.id, 1_000_000n);
      const club = await cloud.prisma.club.findUniqueOrThrow({ where: { id: c.clubId } });
      expect(club.hosting).toBe('ONLINE');
    });

    it('glavniy 72 soat jim: pul qaytadi, kechikkan yakuniy holat farqi keyin yechiladi', async () => {
      const { c, agent, user, tma } = await ready(1_000_000n);
      await scan(agent, tma);
      await tick(2);
      await link.sync();
      const known = (await glavniy.prisma.session.findFirstOrThrow({})).totalCharged;
      expect(await remote().expire()).toBe(0);
      offline();
      await tick(5);
      await agent.requestEnd();
      const real = (await glavniy.prisma.session.findFirstOrThrow({})).totalCharged;
      expect(real).toBeGreaterThan(known);
      await cloud.prisma.glavniyLink.update({
        where: { clubId: c.clubId },
        data: { lastSyncAt: new Date(clock.now().getTime() - 73 * 60 * MIN) },
      });
      expect(await remote().expire()).toBe(1);
      expect(await me(tma)).toMatchObject({ balance: (1_000_000n - known).toString(), held: '0' });
      online();
      await link.sync();
      await link.sync();
      expect((await me(tma)).balance).toBe((1_000_000n - real).toString());
      await ledgerMatches(cloud, user.id, 1_000_000n);
    });

    it('internet yo‘q: QR chiqmaydi, mijozga sababi aytiladi', async () => {
      const { c, agent, tma } = await ready(1_000_000n);
      await expect.poll(() => agent.qr, { timeout: 5000 }).toBeTruthy();
      const { token } = agent.qr!;
      await cloud.http
        .get('/sessions/qr/' + token)
        .set(tma)
        .expect(200);
      vi.spyOn(remote(), 'isOnline').mockReturnValue(false);
      try {
        const res = await cloud.http.post('/sessions/start').set(tma).send({ token }).expect(503);
        expect(res.body.message).toContain('internet');
        expect(await cloud.prisma.walletHold.count({ where: { clubId: c.clubId } })).toBe(0);
      } finally {
        vi.restoreAllMocks();
      }
    });

    it('kassada to‘ldirish: pul glavniydagi smenaga, hamyonga bir marta', async () => {
      const { c, auth, user, tma } = await ready(0n);
      await cloud.http
        .put('/me/wallet/clubs/' + c.clubId)
        .set(tma)
        .expect(204);
      const search = await glavniy.http
        .get(c.base + '/customers')
        .query({ q: 'Vali' })
        .set(auth)
        .expect(200);
      expect((search.body as { id: string }[]).map((x) => x.id)).toContain(user.id);
      const body = { amount: '700000', requestId: randomUUID() };
      const topup = () =>
        glavniy.http.post(`${c.base}/customers/${user.id}/topup`).set(auth).send(body);
      const done = await topup().expect(201);
      expect(done.body.customer.balance).toBe('700000');
      await topup().expect(201);
      expect((await me(tma)).balance).toBe('700000');

      // Javob yo'lda yo'qoldi: pul kassada, keyin o'zi yuboriladi, ikki marta tushmaydi
      globalThis.fetch = async (...args) => {
        const res = await realFetch(...args);
        if (String(args[0]).endsWith('/glavniy/topup')) throw new TypeError('terminated');
        return res;
      };
      const second = await glavniy.http
        .post(`${c.base}/customers/${user.id}/topup`)
        .set(auth)
        .send({ amount: '300000', requestId: randomUUID() })
        .expect(503);
      expect(second.body.code).toBe('TOPUP_QUEUED');
      online();
      await relay().resendTopups();
      expect((await me(tma)).balance).toBe('1000000');
      expect(await glavniy.prisma.payment.count({ where: { performedAt: null } })).toBe(0);
      const shift = await glavniy.http
        .get(c.base + '/shifts/current')
        .set(auth)
        .expect(200);
      expect((shift.body.shift ?? shift.body).cashTopups).toBe('1000000');

      // Ruxsat bermagan mijoz: rad etiladi va smenaga yozilmaydi
      const stranger = await newCustomer(0n);
      const refused = await glavniy.http
        .post(`${c.base}/customers/${stranger.user.id}/topup`)
        .set(auth)
        .send({ amount: '100000', requestId: randomUUID() });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.status).toBeLessThan(500);
      const again = await glavniy.http
        .get(c.base + '/shifts/current')
        .set(auth)
        .expect(200);
      expect((again.body.shift ?? again.body).cashTopups).toBe('1000000');
    });

    it('begona glavniy kaliti yoki kompyuteri bilan QR va hamyon ishlamaydi', async () => {
      await cloud.http.post('/glavniy/qr').send({ pcId: randomUUID() }).expect(401);
      await cloud.http
        .post('/glavniy/customers')
        .set('x-glavniy-secret', 'x')
        .send({ q: 'Vali' })
        .expect(401);
      await cloud.http
        .post('/glavniy/topup')
        .set('x-glavniy-secret', 'x')
        .send({
          userId: randomUUID(),
          staffId: randomUUID(),
          shiftId: randomUUID(),
          amount: '100000',
          requestId: randomUUID(),
        })
        .expect(401);
    });
  });
});
