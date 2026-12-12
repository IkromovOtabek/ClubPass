import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsNamespace } from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { ClockService } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { hashAgentKey } from '../src/realtime/agent-key';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

class FakeClock extends ClockService {
  private t = Date.now();
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

const DAY = 24 * 60 * 60 * 1000;

describe("Platforma: ro'yxatdan o'tish, super admin, filiallar (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let clock: FakeClock;
  let serverUrl: string;
  let http: ReturnType<typeof request>;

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
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  const bearer = (t: string) => ({ Authorization: 'Bearer ' + t });

  async function register(overrides: Record<string, unknown> = {}) {
    const login = 'own-' + randomUUID().slice(0, 8);
    const res = await http
      .post('/auth/register-club')
      .send({
        clubName: 'Arena ' + login,
        address: 'Toshkent',
        firstName: 'Ali',
        phone: '+998 90 123 45 67',
        login,
        password: 'parol-12345',
        ...overrides,
      })
      .expect(201);
    return {
      login,
      clubId: res.body.clubId as string,
      auth: bearer(res.body.accessToken as string),
    };
  }

  async function superAdmin() {
    const login = 'super-' + randomUUID().slice(0, 8);
    await prisma.user.create({
      data: { login, passwordHash: await hashPassword('super-parol-1'), isSuperAdmin: true },
    });
    const res = await http
      .post('/auth/admin/login')
      .send({ login, password: 'super-parol-1' })
      .expect(200);
    return bearer(res.body.accessToken as string);
  }

  /** Agent ulanib `agent.ready` oladimi yoki uziladimi */
  function agentConnects(agentKey: string): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = io(serverUrl + WsNamespace.Agent, {
        auth: { agentKey },
        transports: ['websocket'],
        reconnection: false,
      });
      // resolve avval: disconnect() 'disconnect' hodisasini sinxron chaqiradi
      const done = (ok: boolean) => {
        resolve(ok);
        socket.disconnect();
      };
      socket.once('agent.ready', () => done(true));
      socket.once('disconnect', () => done(false));
      setTimeout(() => done(false), 3000);
    });
  }

  it("egasi ro'yxatdan o'tadi: TRIAL klub, OWNER, sinov muddati", async () => {
    const info = await http.get('/auth/registration').expect(200);
    expect(info.body).toEqual({ enabled: true, trialDays: 7 });
    const { clubId, auth, login } = await register();
    const clubs = await http.get('/clubs').set(auth).expect(200);
    expect(clubs.body).toHaveLength(1);
    expect(clubs.body[0]).toMatchObject({
      id: clubId,
      role: 'OWNER',
      status: 'TRIAL',
      accessState: 'TRIAL',
    });
    const ends = new Date(clubs.body[0].trialEndsAt as string).getTime();
    expect(Math.round((ends - clock.now().getTime()) / DAY)).toBe(7);

    const db = await prisma.club.findUniqueOrThrow({ where: { id: clubId } });
    expect(db.contactPhone).toBe('+998901234567');

    // Panel ishlaydi, egasi xodim qo'sha oladi
    await http
      .get('/clubs/' + clubId + '/pcs')
      .set(auth)
      .expect(200);
    const me = await http.get('/admin/me').set(auth).expect(200);
    expect(me.body).toMatchObject({ login, isSuperAdmin: false });
    expect(JSON.stringify(me.body)).not.toContain('passwordHash');

    // Takroriy login va yaroqsiz ma'lumot
    await http
      .post('/auth/register-club')
      .send({
        clubName: 'X',
        firstName: 'A',
        phone: '+998901234567',
        login,
        password: 'parol-12345',
      })
      .expect(400);
    await http
      .post('/auth/register-club')
      .send({
        clubName: 'Boshqa',
        firstName: 'A',
        phone: '+998901234567',
        login,
        password: 'parol-12345',
      })
      .expect(409);
    await http
      .post('/auth/register-club')
      .send({ clubName: 'Boshqa', firstName: 'A', phone: '12345', login: 'x y', password: '1' })
      .expect(400);
  });

  it('sinov muddati tugasa — panel, agent va sessiya bloklanadi', async () => {
    const { clubId, auth } = await register();
    const zone = await prisma.zone.create({ data: { clubId, name: 'Standart' } });
    await prisma.tariff.create({ data: { zoneId: zone.id, name: 'Kun', pricePerHour: 6000n } });
    const agentKey = 'test-agent-' + randomUUID();
    await prisma.pc.create({
      data: { clubId, zoneId: zone.id, number: 1, agentKeyHash: hashAgentKey(agentKey) },
    });
    expect(await agentConnects(agentKey)).toBe(true);

    await prisma.club.update({
      where: { id: clubId },
      data: { trialEndsAt: new Date(clock.now().getTime() - 1000) },
    });
    const blocked = await http
      .get('/clubs/' + clubId + '/pcs')
      .set(auth)
      .expect(403);
    expect(blocked.body).toMatchObject({ code: 'CLUB_BLOCKED', accessState: 'TRIAL_EXPIRED' });
    // Klublar ro'yxati ochiq — panel bloklangan ekranni ko'rsatadi
    const clubs = await http.get('/clubs').set(auth).expect(200);
    expect(clubs.body[0].accessState).toBe('TRIAL_EXPIRED');
    expect(await agentConnects(agentKey)).toBe(false);
  });

  it("super admin: ro'yxat, faollashtirish, to'xtatish, komissiya; boshqalarga 403", async () => {
    const sa = await superAdmin();
    const { clubId, auth } = await register();

    // Oddiy egasi platformaga kira olmaydi
    await http.get('/platform/clubs').set(auth).expect(403);
    await http.get('/platform/stats').expect(401);
    const { login, password } = await createClubWithStaff(prisma, 'OWNER');
    const ownerTok = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    await http
      .patch('/platform/clubs/' + clubId)
      .set(bearer(ownerTok.body.accessToken as string))
      .send({ status: 'ACTIVE' })
      .expect(403);

    // Super admin klubga bog'lanmagan bo'lsa ham kiradi
    const me = await http.get('/admin/me').set(sa).expect(200);
    expect(me.body.isSuperAdmin).toBe(true);

    const list = await http.get('/platform/clubs').query({ status: 'TRIAL' }).set(sa).expect(200);
    const row = (list.body as { id: string }[]).find((c) => c.id === clubId);
    expect(row).toMatchObject({
      accessState: 'TRIAL',
      contactPhone: '+998901234567',
      stats: { pcs: { total: 0 }, revenue: '0' },
    });
    expect(JSON.stringify(list.body)).not.toContain('passwordHash');
    const stats = await http.get('/platform/stats').set(sa).expect(200);
    expect(stats.body.clubs.total).toBeGreaterThan(0);

    // To'xtatish → egasi bloklanadi; faollashtirish → qayta ishlaydi
    const suspended = await http
      .patch('/platform/clubs/' + clubId)
      .set(sa)
      .send({ status: 'SUSPENDED', platformNote: "To'lov yo'q" })
      .expect(200);
    expect(suspended.body.accessState).toBe('SUSPENDED');
    await http
      .get('/clubs/' + clubId + '/pcs')
      .set(auth)
      .expect(403);

    await http
      .patch('/platform/clubs/' + clubId)
      .set(sa)
      .send({ status: 'ACTIVE', commissionBps: 300 })
      .expect(200);
    await http
      .get('/clubs/' + clubId + '/pcs')
      .set(auth)
      .expect(200);
    const club = await prisma.club.findUniqueOrThrow({ where: { id: clubId } });
    expect(club.commissionBps).toBe(300);

    // Validatsiya
    await http
      .patch('/platform/clubs/' + clubId)
      .set(sa)
      .send({})
      .expect(400);
    await http
      .patch('/platform/clubs/' + clubId)
      .set(sa)
      .send({ commissionBps: 99999 })
      .expect(400);
  });

  it("filial: egasi qo'shadi, sinov muddati uzaymaydi; overview faqat o'z klublari", async () => {
    const { clubId, auth } = await register();
    const first = await prisma.club.findUniqueOrThrow({ where: { id: clubId } });
    clock.advance(5 * DAY);

    const branch = await http
      .post('/clubs')
      .set(auth)
      .send({ name: 'Ikkinchi filial', address: 'Chilonzor' })
      .expect(201);
    expect(branch.body).toMatchObject({ role: 'OWNER', status: 'TRIAL' });
    expect(new Date(branch.body.trialEndsAt as string).getTime()).toBe(
      first.trialEndsAt!.getTime(),
    );

    const overview = await http.get('/clubs/overview').set(auth).expect(200);
    expect((overview.body as { id: string }[]).map((c) => c.id).sort()).toEqual(
      [clubId, branch.body.id as string].sort(),
    );
    expect(overview.body[0]).toMatchObject({ today: { revenue: '0', pcs: { total: 0 } } });

    // Kassir filial qo'sha olmaydi
    const { login, password } = await createClubWithStaff(prisma, 'CASHIER');
    const tok = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    await http
      .post('/clubs')
      .set(bearer(tok.body.accessToken as string))
      .send({ name: 'Begona filial' })
      .expect(403);

    // Faol klub egasining yangi filiali — ACTIVE
    await prisma.club.update({ where: { id: clubId }, data: { status: 'ACTIVE' } });
    const third = await http.post('/clubs').set(auth).send({ name: 'Uchinchi' }).expect(201);
    expect(third.body).toMatchObject({ status: 'ACTIVE', accessState: 'ACTIVE' });
  });

  it("super admin klub egasini qo'shadi: ACTIVE yoki TRIAL, login band — 409", async () => {
    const sa = await superAdmin();
    const login = 'new-' + randomUUID().slice(0, 8);
    const body = {
      clubName: 'Qo‘lda qo‘shilgan',
      firstName: 'Vali',
      phone: '+998901112233',
      login,
      password: 'parol-12345',
      status: 'ACTIVE',
    };
    const res = await http.post('/platform/clubs').set(sa).send(body).expect(201);
    expect(res.body).toMatchObject({
      status: 'ACTIVE',
      accessState: 'ACTIVE',
      trialEndsAt: null,
      owner: { login, firstName: 'Vali' },
    });
    const clubId = res.body.id as string;

    // Egasi kira oladi va klub unga OWNER sifatida ko'rinadi
    const tok = await http
      .post('/auth/admin/login')
      .send({ login, password: 'parol-12345' })
      .expect(200);
    const clubs = await http.get('/clubs').set(bearer(tok.body.accessToken as string)).expect(200);
    expect(clubs.body).toEqual([expect.objectContaining({ id: clubId, role: 'OWNER' })]);
    expect(
      await prisma.auditLog.count({ where: { clubId, action: 'platform.createClub' } }),
    ).toBe(1);

    await http.post('/platform/clubs').set(sa).send(body).expect(409);

    const trial = await http
      .post('/platform/clubs')
      .set(sa)
      .send({ ...body, login: login + 't', status: 'TRIAL', trialDays: 14 })
      .expect(201);
    expect(new Date(trial.body.trialEndsAt as string).getTime()).toBe(
      clock.now().getTime() + 14 * DAY,
    );

    // Validatsiya va huquq
    await http.post('/platform/clubs').set(sa).send({ ...body, login: 'x' }).expect(400);
    const { auth } = await register();
    await http
      .post('/platform/clubs')
      .set(auth)
      .send({ ...body, login: login + 'o' })
      .expect(403);
  });
});
