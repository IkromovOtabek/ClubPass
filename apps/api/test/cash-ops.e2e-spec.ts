import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { createClubWithStaff } from './factories';

describe("Kassa: pul olish/qo'shish, Z-hisobot, balansni tuzatish (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    wallets = app.get(WalletService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  async function setup() {
    const { club, login, password } = await createClubWithStaff(prisma, 'OWNER');
    const o = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    const owner = { Authorization: 'Bearer ' + (o.body.accessToken as string) };
    const cashierLogin = 'kas-' + randomUUID().slice(0, 6);
    await http
      .post('/clubs/' + club.id + '/staff')
      .set(owner)
      .send({ login: cashierLogin, password: 'kassir-pass-1', firstName: 'K', role: 'CASHIER' })
      .expect(201);
    const c = await http
      .post('/auth/admin/login')
      .send({ login: cashierLogin, password: 'kassir-pass-1' })
      .expect(200);
    const cashier = { Authorization: 'Bearer ' + (c.body.accessToken as string) };
    return { club, owner, cashier, base: '/clubs/' + club.id };
  }

  it("pul qo'shish/olish kutilgan naqdga kiradi, olish faqat egasi/admin va qoldiqdan oshmaydi", async () => {
    const { owner, cashier, base } = await setup();
    // Smenasiz — rad
    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '100000', reason: 'Razmen' })
      .expect(409);
    const shift = await http
      .post(base + '/shifts')
      .set(cashier)
      .send({ openingCash: '1000000' })
      .expect(201);

    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '200000' })
      .expect(400);
    await http
      .post(base + '/shifts/current/deposit')
      .set(cashier)
      .send({ amount: '200000', reason: 'Razmen uchun mayda pul' })
      .expect(201);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(cashier)
      .send({ amount: '100000', reason: 'Suv sotib olindi' })
      .expect(403);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(owner)
      .send({ amount: '1200001', reason: 'Inkassatsiya' })
      .expect(400);
    await http
      .post(base + '/shifts/current/withdraw')
      .set(owner)
      .send({ amount: '700000', reason: 'Inkassatsiya' })
      .expect(201);

    const current = await http
      .get(base + '/shifts/current')
      .set(cashier)
      .expect(200);
    expect(current.body).toMatchObject({
      deposits: '200000',
      withdrawals: '700000',
      expectedCash: '500000',
    });

    const report = await http
      .get(base + '/shifts/' + shift.body.id + '/report')
      .set(cashier)
      .expect(200);
    expect(report.body.movements.map((m: { type: string }) => m.type)).toEqual([
      'DEPOSIT',
      'WITHDRAW',
    ]);
    expect(report.body).toMatchObject({
      openingCash: '1000000',
      expectedCash: '500000',
      walletSessions: '0',
      club: { name: expect.any(String) },
    });

    // Farqsiz yopiladi (izoh shart emas)
    const closed = await http
      .post(base + '/shifts/' + shift.body.id + '/close')
      .set(cashier)
      .send({ countedCash: '500000' })
      .expect(200);
    expect(closed.body.difference).toBe('0');

    // Olish audit'da shubhali
    const wd = await prisma.auditLog.findFirstOrThrow({
      where: { clubId: shift.body.clubId, action: 'shifts.withdraw' },
    });
    expect(wd).toMatchObject({ suspicious: true, reason: 'Inkassatsiya' });
    // Yozuvni o'zgartirib bo'lmaydi
    const mv = await prisma.cashMovement.findFirstOrThrow({ where: { shiftId: shift.body.id } });
    await expect(
      prisma.cashMovement.update({ where: { id: mv.id }, data: { amount: 1n } }),
    ).rejects.toThrow();
  });

  it("hamyonni tuzatish: faqat egasi/admin, sabab bilan, takroriy so'rov bir marta, manfiyda balans yetishi kerak", async () => {
    const { club, owner, cashier, base } = await setup();
    const user = await prisma.user.create({
      data: {
        telegramId: BigInt(randomInt(1, 2 ** 47)),
        firstName: 'Ali',
        wallet: { create: {} },
      },
      include: { wallet: true },
    });
    await wallets.credit({ walletId: user.wallet!.id, amount: 100_000n, type: LedgerType.TOPUP });
    const path = base + '/customers/' + user.id + '/adjust';
    const requestId = randomUUID();

    await http
      .post(path)
      .set(cashier)
      .send({ amount: '50000', reason: 'PC buzildi', requestId })
      .expect(403);
    await http.post(path).set(owner).send({ amount: '50000', requestId }).expect(400);
    await http.post(path).set(owner).send({ amount: '0', reason: 'X yoq', requestId }).expect(400);

    const plus = await http
      .post(path)
      .set(owner)
      .send({ amount: '50000', reason: 'PC buzildi, qaytarildi', requestId })
      .expect(201);
    expect(plus.body.customer.balance).toBe('150000');
    // Takroriy bosish — ikkinchi marta qo'shilmaydi
    await http
      .post(path)
      .set(owner)
      .send({ amount: '50000', reason: 'PC buzildi, qaytarildi', requestId })
      .expect(201);
    const minus = await http
      .post(path)
      .set(owner)
      .send({ amount: '-30000', reason: "Noto'g'ri to'ldirish", requestId: randomUUID() })
      .expect(201);
    expect(minus.body.customer.balance).toBe('120000');
    await http
      .post(path)
      .set(owner)
      .send({ amount: '-999999', reason: 'Ushlab qolish', requestId: randomUUID() })
      .expect(402);

    const entries = await prisma.ledgerEntry.findMany({
      where: { walletId: user.wallet!.id, type: LedgerType.MANUAL },
      orderBy: { createdAt: 'asc' },
    });
    expect(entries.map((e) => e.amount)).toEqual([50_000n, -30_000n]);
    expect(entries.every((e) => e.clubId === club.id)).toBe(true);
    const audit = await prisma.auditLog.count({
      where: { clubId: club.id, action: 'customers.adjust', suspicious: true },
    });
    expect(audit).toBe(3);
  });
});
