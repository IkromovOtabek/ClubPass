import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LedgerType, PaymentStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ClockService } from '../src/infra/infra.module';
import { clickSign, type ClickRequest } from '../src/payments/click.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { WalletService } from '../src/wallet/wallet.service';
import { buildInitData } from './factories';
import { TEST_CLICK_SECRET, TEST_PAYME_KEY } from './test-env';

class FakeClock extends ClockService {
  private t = Date.now();
  override now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

const AMOUNT = 1_000_000n; // 10 000 so'm

describe("Onlayn to'ldirish: Click va Payme (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallets: WalletService;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    clock = new FakeClock();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .compile();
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

  async function customer(withPhone = true) {
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Pay' }) };
    const me = await http.get('/me').set(tma).expect(200);
    if (withPhone) {
      await prisma.user.update({
        where: { id: me.body.id },
        data: { phone: '+99890' + randomInt(1_000_000, 9_999_999) },
      });
    }
    return { userId: me.body.id as string, tma };
  }

  async function balance(userId: string): Promise<bigint> {
    return (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).balance;
  }

  async function newPayment(provider: 'CLICK' | 'PAYME', amount = AMOUNT) {
    const c = await customer();
    const res = await http
      .post('/me/payments')
      .set(c.tma)
      .send({ provider, amount: amount.toString() })
      .expect(201);
    return {
      ...c,
      paymentId: res.body.payment.id as string,
      checkoutUrl: res.body.checkoutUrl as string,
    };
  }

  describe('Mini App', () => {
    it('variantlar, chegaralar, telefon talabi, tarix', async () => {
      const c = await customer(false);
      const opts = await http.get('/me/payments/options').set(c.tma).expect(200);
      expect(opts.body).toEqual({ providers: ['CLICK', 'PAYME'], min: '500000', max: '200000000' });

      const body = { provider: 'PAYME', amount: AMOUNT.toString() };
      await http.post('/me/payments').set(c.tma).send(body).expect(409); // telefon yo'q
      await prisma.user.update({
        where: { id: c.userId },
        data: { phone: '+998901112233' + randomInt(0, 9) },
      });
      await http
        .post('/me/payments')
        .set(c.tma)
        .send({ provider: 'PAYME', amount: '100' })
        .expect(400); // chegaradan kam
      await http
        .post('/me/payments')
        .set(c.tma)
        .send({ provider: 'CASH', amount: AMOUNT.toString() })
        .expect(400);

      const payme = await http.post('/me/payments').set(c.tma).send(body).expect(201);
      const decoded = Buffer.from(
        (payme.body.checkoutUrl as string).replace('https://checkout.test.paycom.uz/', ''),
        'base64',
      ).toString();
      expect(decoded).toContain('m=test-payme-merchant');
      expect(decoded).toContain('ac.payment_id=' + payme.body.payment.id);
      expect(decoded).toContain('a=' + AMOUNT.toString());

      const click = await http
        .post('/me/payments')
        .set(c.tma)
        .send({ provider: 'CLICK', amount: AMOUNT.toString() })
        .expect(201);
      const url = new URL(click.body.checkoutUrl);
      expect(url.searchParams.get('service_id')).toBe('1111');
      expect(url.searchParams.get('amount')).toBe('10000.00');
      expect(url.searchParams.get('transaction_param')).toBe(click.body.payment.id);

      const list = await http.get('/me/payments').set(c.tma).expect(200);
      expect(list.body).toHaveLength(2);
      const one = await http
        .get('/me/payments/' + click.body.payment.id)
        .set(c.tma)
        .expect(200);
      expect(one.body).toMatchObject({ status: 'PENDING', provider: 'CLICK' });
      // Boshqa mijoz ko'rmaydi
      const other = await customer();
      await http
        .get('/me/payments/' + click.body.payment.id)
        .set(other.tma)
        .expect(404);
    });
  });

  describe('Click', () => {
    function clickReq(paymentId: string, action: 0 | 1, extra: Partial<ClickRequest> = {}) {
      const r: ClickRequest = {
        click_trans_id: extra.click_trans_id ?? String(randomInt(1, 2 ** 40)),
        service_id: '1111',
        click_paydoc_id: '555',
        merchant_trans_id: paymentId,
        amount: '10000.00',
        action: String(action),
        error: '0',
        error_note: 'Success',
        sign_time: '2026-12-02 10:00:00',
        ...extra,
      };
      return { ...r, sign_string: clickSign(TEST_CLICK_SECRET, r, action === 1) };
    }

    it('prepare → complete: bir marta yoziladi, takroriy complete balansni oshirmaydi', async () => {
      const { paymentId, userId } = await newPayment('CLICK');

      // Noto'g'ri imzo va noto'g'ri summa
      const bad = { ...clickReq(paymentId, 0), sign_string: 'deadbeef'.repeat(4) };
      expect(
        (await http.post('/payments/click/prepare').type('form').send(bad).expect(200)).body.error,
      ).toBe(-1);
      const wrongAmount = clickReq(paymentId, 0, { amount: '9999.00' });
      expect(
        (await http.post('/payments/click/prepare').type('form').send(wrongAmount).expect(200)).body
          .error,
      ).toBe(-2);
      const unknown = clickReq(randomUUID(), 0);
      expect(
        (await http.post('/payments/click/prepare').type('form').send(unknown).expect(200)).body
          .error,
      ).toBe(-5);

      const prep = clickReq(paymentId, 0);
      const prepared = await http
        .post('/payments/click/prepare')
        .type('form')
        .send(prep)
        .expect(200);
      expect(prepared.body).toMatchObject({ error: 0, merchant_trans_id: paymentId });
      const prepareId = String(prepared.body.merchant_prepare_id);
      // Takroriy prepare — o'sha javob
      const again = await http.post('/payments/click/prepare').type('form').send(prep).expect(200);
      expect(again.body).toMatchObject({
        error: 0,
        merchant_prepare_id: prepared.body.merchant_prepare_id,
      });

      // Noto'g'ri prepare id
      const wrongId = clickReq(paymentId, 1, {
        click_trans_id: prep.click_trans_id,
        merchant_prepare_id: '999999999',
      });
      expect(
        (await http.post('/payments/click/complete').type('form').send(wrongId).expect(200)).body
          .error,
      ).toBe(-6);

      const comp = clickReq(paymentId, 1, {
        click_trans_id: prep.click_trans_id,
        merchant_prepare_id: prepareId,
      });
      const completed = await http
        .post('/payments/click/complete')
        .type('form')
        .send(comp)
        .expect(200);
      expect(completed.body).toMatchObject({ error: 0, merchant_confirm_id: Number(prepareId) });
      expect(await balance(userId)).toBe(AMOUNT);

      const repeat = await http
        .post('/payments/click/complete')
        .type('form')
        .send(comp)
        .expect(200);
      expect(repeat.body.error).toBe(-4);
      expect(await balance(userId)).toBe(AMOUNT);
      expect(
        await prisma.ledgerEntry.count({ where: { refId: paymentId, type: LedgerType.TOPUP } }),
      ).toBe(1);
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
        PaymentStatus.COMPLETED,
      );
    });

    it("Click xato bilan complete yuborsa — to'lov bekor, pul qo'shilmaydi", async () => {
      const { paymentId, userId } = await newPayment('CLICK');
      const prep = clickReq(paymentId, 0);
      const prepared = await http
        .post('/payments/click/prepare')
        .type('form')
        .send(prep)
        .expect(200);
      const failed = clickReq(paymentId, 1, {
        click_trans_id: prep.click_trans_id,
        merchant_prepare_id: String(prepared.body.merchant_prepare_id),
        error: '-5017',
        error_note: 'Insufficient funds',
      });
      expect(
        (await http.post('/payments/click/complete').type('form').send(failed).expect(200)).body
          .error,
      ).toBe(-9);
      expect(await balance(userId)).toBe(0n);
      expect(
        (await http.post('/payments/click/prepare').type('form').send(prep).expect(200)).body.error,
      ).toBe(-9);
    });
  });

  describe('Payme', () => {
    const auth = {
      Authorization: 'Basic ' + Buffer.from('Paycom:' + TEST_PAYME_KEY).toString('base64'),
    };

    async function rpc(method: string, params: Record<string, unknown>, headers = auth) {
      const res = await http
        .post('/payments/payme')
        .set(headers)
        .send({ jsonrpc: '2.0', id: randomInt(1, 1e6), method, params })
        .expect(200);
      return res.body as { result?: Record<string, unknown>; error?: { code: number } };
    }

    it("to'liq sikl: check → create → perform (takror) → check → cancel (pul qaytadi) → statement", async () => {
      const { paymentId, userId } = await newPayment('PAYME');
      const account = { payment_id: paymentId };
      const txId = 'payme-' + randomUUID();
      const time = clock.now().getTime();

      expect(
        (
          await rpc(
            'CheckPerformTransaction',
            { amount: Number(AMOUNT), account },
            { Authorization: 'Basic eDp5' },
          )
        ).error?.code,
      ).toBe(-32504);
      expect((await rpc('CheckPerformTransaction', { amount: 100, account })).error?.code).toBe(
        -31001,
      );
      expect(
        (
          await rpc('CheckPerformTransaction', {
            amount: Number(AMOUNT),
            account: { payment_id: randomUUID() },
          })
        ).error?.code,
      ).toBe(-31050);
      expect(
        (await rpc('CheckPerformTransaction', { amount: Number(AMOUNT), account })).result,
      ).toEqual({ allow: true });
      expect((await rpc('UnknownMethod', {})).error?.code).toBe(-32601);

      const created = await rpc('CreateTransaction', {
        id: txId,
        time,
        amount: Number(AMOUNT),
        account,
      });
      expect(created.result).toMatchObject({ transaction: paymentId, state: 1 });
      // Takroriy create — o'sha; boshqa tranzaksiya — band
      expect(
        (await rpc('CreateTransaction', { id: txId, time, amount: Number(AMOUNT), account }))
          .result,
      ).toEqual(created.result);
      expect(
        (
          await rpc('CreateTransaction', {
            id: 'other-' + randomUUID(),
            time,
            amount: Number(AMOUNT),
            account,
          })
        ).error?.code,
      ).toBe(-31099);

      clock.advance(5_000);
      const performed = await rpc('PerformTransaction', { id: txId });
      expect(performed.result).toMatchObject({ transaction: paymentId, state: 2 });
      expect(await balance(userId)).toBe(AMOUNT);
      clock.advance(5_000);
      expect((await rpc('PerformTransaction', { id: txId })).result).toEqual(performed.result);
      expect(await balance(userId)).toBe(AMOUNT);

      const checked = await rpc('CheckTransaction', { id: txId });
      expect(checked.result).toMatchObject({
        state: 2,
        create_time: created.result!.create_time,
        perform_time: performed.result!.perform_time,
        cancel_time: 0,
        reason: null,
      });
      expect((await rpc('CheckTransaction', { id: 'nope' })).error?.code).toBe(-31003);

      const cancelled = await rpc('CancelTransaction', { id: txId, reason: 5 });
      expect(cancelled.result).toMatchObject({ transaction: paymentId, state: -2 });
      expect(await balance(userId)).toBe(0n);
      expect((await rpc('CancelTransaction', { id: txId, reason: 5 })).result).toEqual(
        cancelled.result,
      );
      expect(
        await prisma.ledgerEntry.count({
          where: { refId: paymentId, type: LedgerType.TOPUP_REVERSAL },
        }),
      ).toBe(1);

      const statement = await rpc('GetStatement', { from: time - 1000, to: time + 1000 });
      const txs = (
        statement.result as { transactions: { id: string; state: number; reason: number }[] }
      ).transactions;
      expect(txs.find((t) => t.id === txId)).toMatchObject({
        state: -2,
        reason: 5,
        amount: Number(AMOUNT),
      });
    });

    it("12 soatdan keyin perform bo'lmaydi; ishlatilgan pulni bekor qilib bo'lmaydi", async () => {
      const a = await newPayment('PAYME');
      const txA = 'payme-' + randomUUID();
      await rpc('CreateTransaction', {
        id: txA,
        time: clock.now().getTime(),
        amount: Number(AMOUNT),
        account: { payment_id: a.paymentId },
      });
      clock.advance(12 * 3600 * 1000 + 1);
      expect((await rpc('PerformTransaction', { id: txA })).error?.code).toBe(-31008);
      expect((await rpc('CheckTransaction', { id: txA })).result).toMatchObject({
        state: -1,
        reason: 4,
      });
      expect(await balance(a.userId)).toBe(0n);

      const b = await newPayment('PAYME');
      const txB = 'payme-' + randomUUID();
      await rpc('CreateTransaction', {
        id: txB,
        time: clock.now().getTime(),
        amount: Number(AMOUNT),
        account: { payment_id: b.paymentId },
      });
      await rpc('PerformTransaction', { id: txB });
      // Mijoz pulni sarfladi
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: b.userId } });
      await wallets.debit({ walletId: wallet.id, amount: AMOUNT / 2n, type: LedgerType.MANUAL });
      expect((await rpc('CancelTransaction', { id: txB, reason: 5 })).error?.code).toBe(-31007);
      expect((await rpc('CheckTransaction', { id: txB })).result).toMatchObject({ state: 2 });
    });
  });
});
