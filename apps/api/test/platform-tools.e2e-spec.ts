import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe('Platforma vositalari: dashboard, klub kartasi, moliya, PC, audit (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let sa: Record<string, string>;

  const bearer = (t: string) => ({ Authorization: 'Bearer ' + t });

  async function login(l: string, password: string) {
    const res = await http.post('/auth/admin/login').send({ login: l, password }).expect(200);
    return bearer(res.body.accessToken as string);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    const l = 'super-' + randomUUID().slice(0, 8);
    await prisma.user.create({
      data: { login: l, passwordHash: await hashPassword('super-parol-1'), isSuperAdmin: true },
    });
    sa = await login(l, 'super-parol-1');
  });

  afterAll(async () => {
    await app?.close();
  });

  it("faqat super admin ko'radi", async () => {
    const owner = await createClubWithStaff(prisma, 'OWNER');
    const auth = await login(owner.login, owner.password);
    for (const path of ['dashboard', 'pcs', 'audit', 'payments']) {
      await http
        .get('/platform/' + path)
        .set(auth)
        .expect(403);
      await http.get('/platform/' + path).expect(401);
    }
    await http.get(`/platform/clubs/${owner.club.id}/detail`).set(auth).expect(403);
    await http
      .post(`/platform/clubs/${owner.club.id}/staff/${owner.user.id}/security`)
      .set(auth)
      .send({ action: 'logout', reason: 'sinov uchun' })
      .expect(403);
  });

  it('dashboard: kunlik qatorlar, top klublar, diqqat talab qilganlar', async () => {
    const { club } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Std' } });
    const pc = await prisma.pc.create({ data: { clubId: club.id, zoneId: zone.id, number: 1 } });
    const player = await prisma.user.create({ data: { telegramId: BigInt(Date.now()) } });
    await prisma.session.create({
      data: {
        clubId: club.id,
        pcId: pc.id,
        userId: player.id,
        status: 'ENDED',
        payMode: 'WALLET',
        pricePerMinute: 100n,
        totalCharged: 777_00n,
        startedAt: new Date(),
        endedAt: new Date(),
        paidUntil: new Date(),
      },
    });

    const res = await http.get('/platform/dashboard').query({ days: 7 }).set(sa).expect(200);
    expect(res.body.daily).toHaveLength(7);
    const today = res.body.daily[6] as { revenue: string; newClubs: number };
    expect(BigInt(today.revenue)).toBeGreaterThanOrEqual(777_00n);
    expect(today.newClubs).toBeGreaterThanOrEqual(1);
    expect(res.body.topClubs.length).toBeLessThanOrEqual(5);
    const attention = (res.body.attention as { id: string; reasons: string[] }[]).find(
      (a) => a.id === club.id,
    );
    expect(attention?.reasons).toContain('ALL_OFFLINE');
    await http.get('/platform/dashboard').query({ days: 500 }).set(sa).expect(400);
  });

  it('klub kartasi va xodim xavfsizligi: parol, 2FA, chiqarish, blok', async () => {
    const owner = await createClubWithStaff(prisma, 'OWNER');
    const ownerAuth = await login(owner.login, owner.password);
    const detail = await http.get(`/platform/clubs/${owner.club.id}/detail`).set(sa).expect(200);
    expect(detail.body).toMatchObject({
      id: owner.club.id,
      accessState: 'ACTIVE',
      staff: [{ userId: owner.user.id, role: 'OWNER', twoFactorEnabled: false, locked: false }],
      pcs: { total: 0 },
      settlement: { gross: '0' },
    });
    expect(JSON.stringify(detail.body)).not.toContain('passwordHash');
    await http.get(`/platform/clubs/${randomUUID()}/detail`).set(sa).expect(404);

    const url = `/platform/clubs/${owner.club.id}/staff/${owner.user.id}/security`;
    // Sabab majburiy, parol qisqa bo'lmasin
    await http.post(url).set(sa).send({ action: 'logout' }).expect(400);
    await http
      .post(url)
      .set(sa)
      .send({ action: 'resetPassword', password: '123', reason: 'egasi unutdi' })
      .expect(400);

    // Chiqarish — eski token bekor
    await http.post(url).set(sa).send({ action: 'logout', reason: 'telefon yo‘qoldi' }).expect(200);
    await http.get('/clubs').set(ownerAuth).expect(401);

    // Parolni tiklash — yangi parol bilan kiradi
    await http
      .post(url)
      .set(sa)
      .send({ action: 'resetPassword', password: 'yangi-parol-1', reason: 'egasi unutdi' })
      .expect(200);
    await http
      .post('/auth/admin/login')
      .send({ login: owner.login, password: owner.password })
      .expect(401);
    await login(owner.login, 'yangi-parol-1');

    // 2FA o'chiriladi
    await prisma.user.update({
      where: { id: owner.user.id },
      data: { totpSecret: 'x', totpEnabledAt: new Date() },
    });
    await http
      .post(url)
      .set(sa)
      .send({ action: 'disable2fa', reason: 'telefon almashdi' })
      .expect(200);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } });
    expect(u.totpEnabledAt).toBeNull();
    expect(u.totpSecret).toBeNull();

    // Blok: 5 xato → qulf, super admin ochadi
    for (let i = 0; i < 5; i++) {
      await http.post('/auth/admin/login').send({ login: owner.login, password: 'xato-parol' });
    }
    const locked = await http.get(`/platform/clubs/${owner.club.id}/detail`).set(sa).expect(200);
    expect(locked.body.staff[0].locked).toBe(true);
    await http.post(url).set(sa).send({ action: 'unlock', reason: 'egasi so‘radi' }).expect(200);
    await login(owner.login, 'yangi-parol-1');

    // Audit: shubhali, parol yashirin
    const audit = await prisma.auditLog.findMany({
      where: { clubId: owner.club.id, action: { startsWith: 'platform.security.' } },
      orderBy: { seq: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'platform.security.logout',
      'platform.security.resetPassword',
      'platform.security.disable2fa',
      'platform.security.unlock',
    ]);
    expect(audit.every((a) => a.suspicious)).toBe(true);
    expect(JSON.stringify(audit.map((a) => a.data))).not.toContain('yangi-parol-1');

    // Begona klub xodimi — 404; super admin — 403
    const other = await createClubWithStaff(prisma, 'OWNER');
    await http
      .post(`/platform/clubs/${owner.club.id}/staff/${other.user.id}/security`)
      .set(sa)
      .send({ action: 'logout', reason: 'sinov uchun' })
      .expect(404);
    await prisma.user.update({ where: { id: other.user.id }, data: { isSuperAdmin: true } });
    await http
      .post(`/platform/clubs/${other.club.id}/staff/${other.user.id}/security`)
      .set(sa)
      .send({ action: 'logout', reason: 'sinov uchun' })
      .expect(403);
  });

  it("moliya va to'lovlar", async () => {
    const { club } = await createClubWithStaff(prisma, 'OWNER');
    const user = await prisma.user.create({
      data: { telegramId: BigInt(Date.now()) + 7n, firstName: 'Mijoz' },
    });
    await prisma.payment.create({
      data: {
        userId: user.id,
        provider: 'CLICK',
        amount: 50_000_00n,
        status: 'COMPLETED',
        clubId: club.id,
      },
    });
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    const fin = await http.get('/platform/finance').query({ from, to }).set(sa).expect(200);
    expect(fin.body.clubs.some((c: { id: string }) => c.id === club.id)).toBe(true);
    expect(fin.body.payments).toEqual(
      expect.arrayContaining([expect.objectContaining({ provider: 'CLICK' })]),
    );
    await http.get('/platform/finance').query({ from: to, to: from }).set(sa).expect(400);

    const list = await http
      .get('/platform/payments')
      .query({ clubId: club.id, limit: 1 })
      .set(sa)
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        provider: 'CLICK',
        amount: '5000000',
        club: { id: club.id, name: club.name },
      }),
    ]);
    expect(list.body.nextCursor).toBeNull();
  });

  it('kompyuterlar va audit: filtr va sahifalash', async () => {
    const { club } = await createClubWithStaff(prisma, 'OWNER');
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Std' } });
    await prisma.pc.createMany({
      data: [
        {
          clubId: club.id,
          zoneId: zone.id,
          number: 1,
          hostname: 'ARENA-PC-01',
          agentVersion: '0.1.7',
        },
        { clubId: club.id, zoneId: zone.id, number: 2, hostname: 'ARENA-PC-02' },
      ],
    });
    const pcs = await http.get('/platform/pcs').query({ clubId: club.id }).set(sa).expect(200);
    expect(pcs.body.summary).toMatchObject({ total: 2, online: 0 });
    expect(pcs.body.pcs[0]).toMatchObject({ number: 1, online: false, club: { id: club.id } });
    expect(pcs.body.pcs[0].health).toBeUndefined();
    const found = await http
      .get('/platform/pcs')
      .query({ clubId: club.id, q: 'pc-02', filter: 'offline' })
      .set(sa)
      .expect(200);
    expect(found.body.pcs.map((p: { number: number }) => p.number)).toEqual([2]);

    for (let i = 0; i < 3; i++) {
      await http
        .patch('/platform/clubs/' + club.id)
        .set(sa)
        .send({ platformNote: 'izoh ' + i })
        .expect(200);
    }
    const page1 = await http
      .get('/platform/audit')
      .query({ clubId: club.id, action: 'platform.', limit: 2 })
      .set(sa)
      .expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.items[0]).toMatchObject({
      club: { id: club.id },
      actor: { isSuperAdmin: true },
    });
    const page2 = await http
      .get('/platform/audit')
      .query({ clubId: club.id, action: 'platform.', limit: 2, cursor: page1.body.nextCursor })
      .set(sa)
      .expect(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });
});
