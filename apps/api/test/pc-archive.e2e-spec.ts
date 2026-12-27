import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

describe("Kompyuterni ro'yxatdan o'chirish (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup(role: 'OWNER' | 'CASHIER' = 'OWNER') {
    const { club, user, login, password } = await createClubWithStaff(prisma, role);
    const zone = await prisma.zone.create({ data: { clubId: club.id, name: 'Z' } });
    const pc = await prisma.pc.create({
      data: {
        clubId: club.id,
        zoneId: zone.id,
        number: 1,
        mapX: 1,
        mapY: 1,
        agentKeyHash: 'hash-' + club.id,
      },
    });
    const res = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const auth = { Authorization: 'Bearer ' + (res.body.accessToken as string) };
    return { club, user, zone, pc, auth, base: '/clubs/' + club.id };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function addSession(c: Ctx) {
    const shift = await prisma.cashShift.create({
      data: { clubId: c.club.id, openedById: c.user.id, openingCash: 0n, closedAt: new Date() },
    });
    const now = Date.now();
    return prisma.session.create({
      data: {
        clubId: c.club.id,
        pcId: c.pc.id,
        payMode: 'CASH',
        openedById: c.user.id,
        shiftId: shift.id,
        status: 'ENDED',
        pricePerMinute: 100n,
        totalCharged: 1000n,
        startedAt: new Date(now - 600_000),
        paidUntil: new Date(now),
        endedAt: new Date(now),
      },
    });
  }

  it("tarixi yo'q kompyuter butunlay o'chadi", async () => {
    const c = await setup();
    await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(204);
    expect(await prisma.pc.findUnique({ where: { id: c.pc.id } })).toBeNull();
  });

  it("tarixi bori arxivlanadi: ro'yxatda yo'q, raqami bo'sh, hisobot saqlanadi", async () => {
    const c = await setup();
    const session = await addSession(c);
    await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(204);

    const row = await prisma.pc.findUniqueOrThrow({ where: { id: c.pc.id } });
    expect(row).toMatchObject({
      number: 1,
      status: 'OFFLINE',
      agentKeyHash: null,
      mapX: null,
      mapY: null,
    });
    expect(row.archivedAt).not.toBeNull();
    expect(await prisma.session.findUnique({ where: { id: session.id } })).not.toBeNull();
    expect((await http.get(`${c.base}/pcs`).set(c.auth).expect(200)).body).toEqual([]);
    const zones = await http.get(`${c.base}/zones`).set(c.auth).expect(200);
    expect(zones.body[0]._count.pcs).toBe(0);
    // Arxivdagi kompyuterga amal qilib bo'lmaydi
    await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(404);
    await http.post(`${c.base}/pcs/${c.pc.id}/pairing-code`).set(c.auth).expect(404);

    // O'sha raqam va katak yangi kompyuterga beriladi, ikkinchi marta — yo'q
    const body = { zoneId: c.zone.id, number: 1 };
    const fresh = await http.post(`${c.base}/pcs`).set(c.auth).send(body).expect(201);
    await http.post(`${c.base}/pcs`).set(c.auth).send(body).expect(409);
    await http
      .patch(`${c.base}/pcs/${fresh.body.id as string}`)
      .set(c.auth)
      .send({ mapX: 1, mapY: 1 })
      .expect(200);

    const today = new Date().toLocaleDateString('en-CA', { timeZone: c.club.timezone });
    const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const report = await http
      .get(`${c.base}/reports/summary?from=${from}&to=${today}`)
      .set(c.auth)
      .expect(200);
    expect(JSON.stringify(report.body)).toContain(c.pc.id);
  });

  it("faol broni bor yoki band kompyuter o'chmaydi", async () => {
    const c = await setup();
    const startsAt = new Date(Date.now() + 86_400_000);
    const booking = await prisma.booking.create({
      data: {
        clubId: c.club.id,
        pcId: c.pc.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
      },
    });
    const res = await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(409);
    expect(res.body.message).toContain('bron');
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
    await prisma.pc.update({ where: { id: c.pc.id }, data: { status: 'IN_USE' } });
    await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(409);
    await prisma.pc.update({ where: { id: c.pc.id }, data: { status: 'OFFLINE' } });
    await http.delete(`${c.base}/pcs/${c.pc.id}`).set(c.auth).expect(204);
  });

  it("kassir va boshqa klub xodimi o'chira olmaydi", async () => {
    const cashier = await setup('CASHIER');
    await http.delete(`${cashier.base}/pcs/${cashier.pc.id}`).set(cashier.auth).expect(403);
    const other = await setup();
    await http.delete(`${other.base}/pcs/${cashier.pc.id}`).set(other.auth).expect(404);
  });
});
