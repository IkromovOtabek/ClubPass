import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { ClockService } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData, createClubWithStaff } from './factories';

class FakeClock extends ClockService {
  private t = Date.now();
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Bir martalik kirish kodi (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let clock: FakeClock;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    clock = new FakeClock();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    serverUrl = 'http://127.0.0.1:' + port;
    prisma = app.get(PrismaService);
    wallets = app.get(WalletService);
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    for (const a of agents.splice(0)) a.disconnect();
    await prisma.session.updateMany({
      where: { status: SessionStatus.ACTIVE },
      data: { status: SessionStatus.FORCE_ENDED, endReason: 'TEST_CLEANUP' },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup(pcs = 1) {
    const { club, login, password } = await createClubWithStaff(prisma, 'CASHIER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const keys: string[] = [];
    for (let n = 1; n <= pcs; n++) {
      const agentKey = 'test-agent-' + randomUUID();
      keys.push(agentKey);
      await prisma.pc.create({
        data: { clubId: club.id, zoneId: zone.id, number: n, agentKeyHash: hashAgentKey(agentKey) },
      });
    }
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, keys, auth, base: '/clubs/' + club.id };
  }

  async function connect(agentKey: string) {
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return agent;
  }

  it('naqd kod: smena shart, kod bilan kompyuter ochiladi, ikkinchi marta ishlamaydi', async () => {
    const { keys, auth, base } = await setup(2);
    await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ prepaidMinutes: 60 })
      .expect(409); // smena yo'q
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ prepaidMinutes: 60, prepaidAmount: '1000' })
      .expect(400);
    const created = await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ prepaidMinutes: 60 })
      .expect(201);
    expect(created.body.code).toMatch(/^\d{6}$/);
    expect(created.body.kind).toBe('CASH');

    const list = await http
      .get(base + '/access-codes')
      .set(auth)
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(created.body.code);
    expect(JSON.stringify(list.body)).not.toContain('codeHash');

    // Ishlatilmagan naqd kod bilan smena yopilmaydi
    const shift = await http
      .get(base + '/shifts/current')
      .set(auth)
      .expect(200);
    await http
      .post(base + '/shifts/' + shift.body.id + '/close')
      .set(auth)
      .send({ countedCash: '0' })
      .expect(409);

    const a1 = await connect(keys[0]!);
    const unlocked = waitFor<{ payMode: string; prepaidMinutes: number }>(a1, 'unlocked');
    expect(await a1.codeLogin(created.body.code as string)).toEqual({ ok: true });
    const p = await unlocked;
    expect(p).toMatchObject({ payMode: 'CASH', prepaidMinutes: 60 });

    const a2 = await connect(keys[1]!);
    const again = await a2.codeLogin(created.body.code as string);
    expect(again.ok).toBe(false);
    const row = await prisma.accessCode.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.sessionId).toBeTruthy();
  });

  it('kassir faqat naqd kod yaratadi va bekor qilingan kod ishlamaydi', async () => {
    const { keys, auth, base } = await setup(1);
    const tma = {
      Authorization: 'tma ' + buildInitData({ id: randomInt(1, 2 ** 47), first_name: 'M' }),
    };
    const me = await http.get('/me').set(tma).expect(200);
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 100_000n, type: LedgerType.TOPUP });

    await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ userId: randomUUID() })
      .expect(400);
    await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ userId: me.body.id, prepaidMinutes: 30 })
      .expect(400);
    await http
      .post(base + '/shifts')
      .set(auth)
      .send({ openingCash: '0' })
      .expect(201);
    const cancelled = await http
      .post(base + '/access-codes')
      .set(auth)
      .send({ prepaidMinutes: 30 })
      .expect(201);
    await http
      .post(base + '/access-codes/' + cancelled.body.id + '/cancel')
      .set(auth)
      .expect(204);
    const agent = await connect(keys[0]!);
    expect((await agent.codeLogin(cancelled.body.code as string)).ok).toBe(false);
    const count = await prisma.session.count({
      where: { userId: me.body.id, status: 'ACTIVE' },
    });
    expect(count).toBe(0);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } })).balance).toBe(
      100_000n,
    );
  });

  it("muddati o'tgan kod va noto'g'ri urinishlar chegarasi; begona klub kodi ishlamaydi", async () => {
    const first = await setup(1);
    const other = await setup(1);
    await http
      .post(other.base + '/shifts')
      .set(other.auth)
      .send({ openingCash: '0' })
      .expect(201);
    const foreign = await http
      .post(other.base + '/access-codes')
      .set(other.auth)
      .send({ prepaidMinutes: 30 })
      .expect(201);
    const agent = await connect(first.keys[0]!);
    expect((await agent.codeLogin(foreign.body.code as string)).ok).toBe(false);

    await http
      .post(first.base + '/shifts')
      .set(first.auth)
      .send({ openingCash: '0' })
      .expect(201);
    const expiring = await http
      .post(first.base + '/access-codes')
      .set(first.auth)
      .send({ prepaidMinutes: 30 })
      .expect(201);
    clock.advance(31 * 60_000);
    expect((await agent.codeLogin(expiring.body.code as string)).ok).toBe(false);

    // Yana 3 noto'g'ri urinish (jami 5) — endi to'g'ri kod ham bloklanadi
    for (let i = 0; i < 3; i++) await agent.codeLogin('000000');
    const fresh = await http
      .post(first.base + '/access-codes')
      .set(first.auth)
      .send({ prepaidMinutes: 30 })
      .expect(201);
    const blocked = await agent.codeLogin(fresh.body.code as string);
    expect(blocked).toMatchObject({ ok: false, status: 429 });
    expect((await agent.codeLogin('12ab')).ok).toBe(false);
  });
});
