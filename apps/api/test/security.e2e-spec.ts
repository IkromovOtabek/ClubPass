import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsNamespace } from '@clubpass/shared';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { base32Decode, hotp, totpStep } from '../src/auth/totp';
import { ClockService } from '../src/infra/infra.module';
import { PrismaService } from '../src/prisma/prisma.service';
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

describe('Xodim xavfsizligi: blok, 2FA, PIN (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let wsUrl: string;
  const clock = new FakeClock();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0, '127.0.0.1');
    wsUrl = 'http://127.0.0.1:' + (app.getHttpServer().address() as AddressInfo).port + WsNamespace.Admin;
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const codeFor = (secret: string) => hotp(base32Decode(secret), totpStep(clock.now()));

  async function token(login: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    return bearer(res.body.accessToken as string);
  }

  it("5 ta xato paroldan keyin hisob 15 daqiqaga bloklanadi va bu audit'ga tushadi", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    for (let i = 0; i < 5; i++) {
      await http.post('/auth/admin/login').send({ login, password: 'wrong-pass-1' }).expect(401);
    }
    const locked = await http.post('/auth/admin/login').send({ login, password }).expect(429);
    expect(locked.body).toMatchObject({ code: 'ACCOUNT_LOCKED' });
    expect(locked.body.retryAfterSec).toBeGreaterThan(0);

    const rows = await prisma.auditLog.findMany({
      where: { clubId: club.id },
      orderBy: { seq: 'asc' },
      select: { action: true, suspicious: true },
    });
    expect(rows.map((r) => r.action)).toEqual([
      'auth.loginFailed',
      'auth.loginFailed',
      'auth.loginFailed',
      'auth.loginFailed',
      'auth.locked',
    ]);
    expect(rows[4]!.suspicious).toBe(true);
  });

  it("2FA: sozlash, kod bilan kirish, kodni qayta ishlatib bo'lmaydi; egasi majburiy qiladi", async () => {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const initial = await token(login, password);
    const base = '/clubs/' + club.id;

    // 2FA'siz egasi majburiy qila olmaydi
    await http.patch(base).set(initial).send({ require2fa: true }).expect(400);

    await http.post('/admin/me/2fa/setup').set(initial).send({}).expect(400);
    await http.post('/admin/me/2fa/setup').set(initial).send({ password: 'incorrect' }).expect(401);
    const setup = await http.post('/admin/me/2fa/setup').set(initial).send({ password }).expect(200);
    const secret = setup.body.secret as string;
    expect(setup.body.otpauthUrl).toContain('otpauth://totp/ClubPass%3A' + login);
    await http.post('/admin/me/2fa/enable').set(initial).send({ code: '000000' }).expect(401);
    const enabled = await http
      .post('/admin/me/2fa/enable')
      .set(initial)
      .send({ code: codeFor(secret) })
      .expect(200);
    await http.get('/admin/me').set(initial).expect(401);
    const owner = bearer(enabled.body.accessToken as string);
    const me = await http.get('/admin/me').set(owner).expect(200);
    expect(me.body).toMatchObject({ twoFactorEnabled: true, hasPin: false });
    const stored = await prisma.user.findUniqueOrThrow({ where: { login } });
    expect(stored.totpSecret).not.toContain(secret);

    // Login endi kod so'raydi
    clock.advance(30_000);
    const step1 = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    expect(step1.body).toEqual({ twoFactorRequired: true, challenge: expect.any(String) });
    expect(step1.body.accessToken).toBeUndefined();
    // challenge oddiy token sifatida ishlamaydi
    await http.get('/admin/me').set(bearer(step1.body.challenge)).expect(401);
    await http
      .post('/auth/admin/2fa')
      .send({ challenge: step1.body.challenge, code: '123456' })
      .expect(401);
    const code = codeFor(secret);
    const ok = await http
      .post('/auth/admin/2fa')
      .send({ challenge: step1.body.challenge, code })
      .expect(200);
    await http.get('/admin/me').set(bearer(ok.body.accessToken)).expect(200);
    // Shu kod ikkinchi marta qabul qilinmaydi
    const again = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    await http.post('/auth/admin/2fa').send({ challenge: again.body.challenge, code }).expect(401);

    // Majburiy 2FA: administrator 2FA'siz klubga kira olmaydi, kassir kiradi
    const adminLogin = 'adm-' + randomUUID().slice(0, 6);
    const cashierLogin = 'kas-' + randomUUID().slice(0, 6);
    for (const [l, role] of [
      [adminLogin, 'ADMIN'],
      [cashierLogin, 'CASHIER'],
    ] as const) {
      await http
        .post(base + '/staff')
        .set(owner)
        .send({ login: l, password: 'staff-pass-1', firstName: 'X', role })
        .expect(201);
    }
    await http.patch(base).set(owner).send({ require2fa: true }).expect(200);
    const admin = await token(adminLogin, 'staff-pass-1');
    const cashier = await token(cashierLogin, 'staff-pass-1');
    const denied = await http
      .get(base + '/pcs')
      .set(admin)
      .expect(403);
    expect(denied.body).toMatchObject({ code: 'TWO_FACTOR_REQUIRED' });
    await http
      .get(base + '/pcs')
      .set(cashier)
      .expect(200);
    const clubs = await http.get('/clubs').set(admin).expect(200);
    expect(clubs.body[0]).toMatchObject({ id: club.id, twoFactorSetupRequired: true });
    const deniedSocket = io(wsUrl, {
      auth: { token: admin.Authorization.slice('Bearer '.length) },
      transports: ['websocket'], autoConnect: false, reconnection: false,
    });
    try {
      const denied = new Promise<Error>((resolve, reject) => {
        deniedSocket.once('connect', () => reject(new Error('2FA talabiga qaramay ulandi')));
        deniedSocket.once('connect_error', resolve);
      });
      deniedSocket.connect();
      expect(await denied).toMatchObject({ message: 'ADMIN_WS_FORBIDDEN' });
    } finally {
      deniedSocket.disconnect();
    }
    // Klubni ochish uchun 2FA sozlash ekrani ishlaydi (klubga bog'lanmagan endpoint)
    await http.post('/admin/me/2fa/setup').set(admin).send({ password: 'staff-pass-1' }).expect(200);

    // Majburiy bo'lsa egasi 2FA'ni o'chira olmaydi
    clock.advance(30_000);
    await http
      .post('/admin/me/2fa/disable')
      .set(owner)
      .send({ password, code: codeFor(secret) })
      .expect(409);

    const actions = (
      await prisma.auditLog.findMany({ where: { clubId: club.id }, select: { action: true } })
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(['auth.twoFactorEnabled', 'auth.login', 'auth.twoFactorFailed']),
    );
  });

  it("parol almashganda eski token va ochiq WebSocket bekor qilinadi", async () => {
    const { login, password } = await createClubWithStaff(prisma, 'OWNER');
    const old = await token(login, password);
    const ws = io(wsUrl, {
      auth: { token: old.Authorization.slice('Bearer '.length) },
      transports: ['websocket'], autoConnect: false, reconnection: false,
    });
    try {
      const connected = new Promise<void>((resolve, reject) => {
        ws.once('connect', resolve);
        ws.once('connect_error', reject);
      });
      ws.connect();
      await connected;
      const disconnected = new Promise<string>((resolve) => ws.once('disconnect', resolve));
      const changed = await http.put('/admin/me/password').set(old)
        .send({ password, newPassword: 'new-secure-pass-1' }).expect(200);
      expect(await disconnected).toBe('io server disconnect');
      await http.get('/admin/me').set(old).expect(401);
      await http.get('/admin/me').set(bearer(changed.body.accessToken as string)).expect(200);
      await http.post('/auth/admin/login').send({ login, password }).expect(401);
    } finally {
      ws.disconnect();
    }
  });

  it("PIN: parol bilan o'rnatiladi, qulfni ochadi, 5 xatodan keyin bloklanadi", async () => {
    const { login, password } = await createClubWithStaff(prisma, 'CASHIER');
    const cashier = await token(login, password);

    await http
      .put('/admin/me/pin')
      .set(cashier)
      .send({ password: 'wrong-pass-1', pin: '1234' })
      .expect(401);
    await http.put('/admin/me/pin').set(cashier).send({ password, pin: '12a4' }).expect(400);
    await http.put('/admin/me/pin').set(cashier).send({ password, pin: '1234' }).expect(200);
    expect((await http.get('/admin/me').set(cashier)).body.hasPin).toBe(true);
    const stored = await prisma.user.findUniqueOrThrow({ where: { login } });
    expect(stored.pinHash).not.toContain('1234');

    await http.post('/admin/me/unlock').set(cashier).send({ pin: '1234' }).expect(200);
    await http.post('/admin/me/unlock').set(cashier).send({ password }).expect(200);
    await http.post('/admin/me/unlock').set(cashier).send({}).expect(400);
    for (let i = 0; i < 5; i++) {
      await http.post('/admin/me/unlock').set(cashier).send({ pin: '9999' }).expect(401);
    }
    await http.post('/admin/me/unlock').set(cashier).send({ pin: '1234' }).expect(429);
  });
});
