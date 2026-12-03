import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, SessionStatus } from '@prisma/client';
import { ServerToAdminEvent, WsNamespace, type ChatUpdatedPayload } from '@clubpass/shared';
import { randomInt, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import request from 'supertest';
import { FakeAgent } from '../scripts/fake-agent.lib';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData, createClubWithStaff } from './factories';

function waitFor<T = unknown>(agent: FakeAgent, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(event + ' kutildi, kelmadi')), timeoutMs);
    agent.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Mijoz ↔ xodim chati (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let serverUrl: string;
  let http: ReturnType<typeof request>;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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

  async function setup() {
    const { club, login, password } = await createClubWithStaff(prisma, 'CASHIER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6_000n } });
    const agentKey = 'test-agent-' + randomUUID();
    const pc = await prisma.pc.create({
      data: { clubId: club.id, zoneId: zone.id, number: 7, agentKeyHash: hashAgentKey(agentKey) },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const token = res.body.accessToken as string;
    const auth = { Authorization: 'Bearer ' + token };
    const agent = new FakeAgent({ serverUrl, agentKey, timers: false });
    agents.push(agent);
    const qr = waitFor(agent, 'qr');
    await agent.connect();
    await qr;
    return { club, pc, auth, token, agent, base: '/clubs/' + club.id };
  }

  /** Admin WS: klub xonasiga qo'shilib, `chat.updated`ni kutadi */
  async function adminSocket(token: string, clubId: string) {
    const socket = io(serverUrl + WsNamespace.Admin, {
      auth: { token, clubId },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return socket;
  }

  it("kompyuterdan (anonim) chaqiruv → admin ko'radi va javob beradi → ekranga keladi", async () => {
    const { pc, auth, token, agent, base, club } = await setup();
    const admin = await adminSocket(token, club.id);
    const updated = new Promise<ChatUpdatedPayload>((resolve) =>
      admin.once(ServerToAdminEvent.ChatUpdated, resolve),
    );

    expect((await agent.chatSend('', false)).ok).toBe(false);
    const sent = await agent.chatSend('', true);
    expect(sent.ok).toBe(true);
    expect((await updated).isCall).toBe(true);
    await agent.chatSend('Sichqoncha ishlamayapti');

    const threads = await http
      .get(base + '/chats')
      .set(auth)
      .expect(200);
    expect(threads.body).toHaveLength(1);
    expect(threads.body[0]).toMatchObject({ unread: 2, pc: { number: 7 }, user: null });
    const thread = threads.body[0].id as string;

    const msgs = await http
      .get(base + '/chats/' + thread + '/messages')
      .set(auth)
      .expect(200);
    expect(msgs.body.map((m: { isCall: boolean }) => m.isCall)).toEqual([true, false]);
    expect(
      (
        await http
          .get(base + '/chats')
          .set(auth)
          .expect(200)
      ).body[0].unread,
    ).toBe(0);

    const incoming = waitFor<{ body: string; sender: string }>(agent, 'chat.message');
    await http
      .post(base + '/chats/' + thread + '/messages')
      .set(auth)
      .send({ body: 'Hozir boraman' })
      .expect(201);
    expect(await incoming).toMatchObject({ body: 'Hozir boraman', sender: 'STAFF' });
    const history = await agent.chatHistory();
    expect(history.messages).toHaveLength(3);

    // Begona klub xodimi bu suhbatni ko'rmaydi
    const other = await setup();
    await http
      .get(other.base + '/chats/' + thread + '/messages')
      .set(other.auth)
      .expect(404);
    expect(pc.id).toBeTruthy();
    admin.disconnect();
  });

  it("Telegram mijozi: Mini App'dan yozadi; kompyuterda o'tirsa xabarlar bitta suhbatda; limit", async () => {
    const { auth, agent, base, club } = await setup();
    const tma = {
      Authorization: 'tma ' + buildInitData({ id: randomInt(1, 2 ** 47), first_name: 'Ali' }),
    };
    const me = await http.get('/me').set(tma).expect(200);

    await http
      .post('/me/chats/' + club.id + '/messages')
      .set(tma)
      .send({ body: '' })
      .expect(400);
    await http
      .post('/me/chats/' + randomUUID() + '/messages')
      .set(tma)
      .send({ body: 'salom' })
      .expect(404);
    await http
      .post('/me/chats/' + club.id + '/messages')
      .set(tma)
      .send({ body: 'Bugun ochiqmisiz?' })
      .expect(201);

    // Kompyuterda hamyon sessiyasi — o'sha suhbatga yozadi
    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: me.body.id } });
    await wallets.credit({ walletId: wallet.id, amount: 100_000n, type: LedgerType.TOPUP });
    await http
      .get('/sessions/qr/' + agent.qr!.token)
      .set(tma)
      .expect(200);
    await http.post('/sessions/start').set(tma).send({ token: agent.qr!.token }).expect(201);
    const fromPc = await agent.chatSend('Cola olib keling');
    expect(fromPc.messages).toHaveLength(2);

    const threads = await http
      .get(base + '/chats')
      .set(auth)
      .expect(200);
    expect(threads.body).toHaveLength(1);
    expect(threads.body[0]).toMatchObject({ user: { firstName: 'Ali' }, unread: 2 });

    const incoming = waitFor<{ body: string }>(agent, 'chat.message');
    await http
      .post(base + '/chats/' + threads.body[0].id + '/messages')
      .set(auth)
      .send({ body: 'Olib boraman' })
      .expect(201);
    expect((await incoming).body).toBe('Olib boraman');

    const mine = await http.get('/me/chats').set(tma).expect(200);
    expect(mine.body[0]).toMatchObject({ clubName: club.name, unread: 1 });
    const msgs = await http
      .get('/me/chats/' + club.id + '/messages')
      .set(tma)
      .expect(200);
    expect(msgs.body.map((m: { body: string }) => m.body)).toEqual([
      'Bugun ochiqmisiz?',
      'Cola olib keling',
      'Olib boraman',
    ]);
    expect((await http.get('/me/chats').set(tma).expect(200)).body[0].unread).toBe(0);

    // Daqiqasiga 10 ta (2 + 8) — 11-chisi 429
    for (let i = 0; i < 8; i++) {
      await http
        .post('/me/chats/' + club.id + '/messages')
        .set(tma)
        .send({ body: 'x' + i })
        .expect(201);
    }
    await http
      .post('/me/chats/' + club.id + '/messages')
      .set(tma)
      .send({ body: 'ortiqcha' })
      .expect(429);
  });
});
