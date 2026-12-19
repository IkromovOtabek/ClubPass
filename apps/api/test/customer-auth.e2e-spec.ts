import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createSign, generateKeyPairSync, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GoogleIdTokenService } from '../src/auth/customer/google-id-token.service';
import { TelegramLoginService } from '../src/auth/customer/telegram-login.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { UsersService } from '../src/users/users.service';
import { buildInitData, createClubWithStaff } from './factories';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-kid-1';

describe('Mobil ilova: mijoz kirishi (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let jwt: JwtService;
  let google: GoogleIdTokenService;
  let logins: TelegramLoginService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    jwt = app.get(JwtService);
    google = app.get(GoogleIdTokenService);
    logins = app.get(TelegramLoginService);
    vi.spyOn(google, 'clientIds', 'get').mockReturnValue([CLIENT_ID]);
    vi.spyOn(google, 'fetchKeys').mockResolvedValue({
      keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }],
      maxAgeSec: 3600,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Google kabi RS256 idToken (test kaliti bilan) */
  const idToken = (
    sub: string,
    opts: { aud?: string; iss?: string; email?: string; expiresIn?: number; kid?: string } = {},
  ) => {
    const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const data =
      b64({ alg: 'RS256', typ: 'JWT', kid: opts.kid ?? KID }) +
      '.' +
      b64({
        sub,
        aud: opts.aud ?? CLIENT_ID,
        iss: opts.iss ?? 'https://accounts.google.com',
        iat: now,
        exp: now + (opts.expiresIn ?? 600),
        email: opts.email ?? sub + '@gmail.com',
        email_verified: true,
        given_name: 'Ali',
      });
    return (
      data + '.' + createSign('RSA-SHA256').update(data).sign(privateKey).toString('base64url')
    );
  };
  const bearer = (t: string) => ({ Authorization: 'Bearer ' + t });

  it("Google: ro'yxatdan o'tish, qayta kirish, me/* ishlaydi, refresh aylanadi, chiqish", async () => {
    const sub = 'g-' + randomUUID();
    const first = await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub) })
      .expect(200);
    expect(first.body).toMatchObject({
      expiresIn: 3600,
      user: { firstName: 'Ali', email: sub + '@gmail.com', hasGoogle: true, hasTelegram: false },
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { googleId: sub },
      include: { wallet: true },
    });
    expect(user.wallet).not.toBeNull();

    // Mavjud mijoz endpointlari Bearer bilan
    const me = await http.get('/me').set(bearer(first.body.accessToken)).expect(200);
    expect(me.body.id).toBe(user.id);
    await http.get('/me/bookings').set(bearer(first.body.accessToken)).expect(200);
    await http.get('/me/account').set(bearer(first.body.accessToken)).expect(200);

    const again = await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub) })
      .expect(200);
    expect(again.body.user.id).toBe(user.id);
    expect(await prisma.user.count({ where: { googleId: sub } })).toBe(1);

    const r1 = await http
      .post('/auth/customer/refresh')
      .send({ refreshToken: first.body.refreshToken })
      .expect(200);
    expect(r1.body.refreshToken).not.toBe(first.body.refreshToken);
    // Eskisi bir martalik
    await http
      .post('/auth/customer/refresh')
      .send({ refreshToken: first.body.refreshToken })
      .expect(401);

    await http
      .post('/auth/customer/logout')
      .send({ refreshToken: r1.body.refreshToken })
      .expect(204);
    await http
      .post('/auth/customer/refresh')
      .send({ refreshToken: r1.body.refreshToken })
      .expect(401);

    // Barcha qurilmalardan chiqish: access va refresh tokenlar yaroqsiz
    await http.post('/me/account/logout-all').set(bearer(again.body.accessToken)).expect(204);
    await http.get('/me').set(bearer(again.body.accessToken)).expect(401);
    await http
      .post('/auth/customer/refresh')
      .send({ refreshToken: again.body.refreshToken })
      .expect(401);
  });

  it("Google: noto'g'ri aud/iss/muddat/imzo — 401; sozlanmagan — 503; admin tokeni mijoz sifatida o'tmaydi", async () => {
    const sub = 'g-' + randomUUID();
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub, { aud: 'boshqa' }) })
      .expect(401);
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub, { iss: 'https://evil.example' }) })
      .expect(401);
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub, { expiresIn: -3600 }) })
      .expect(401);
    const forged = jwt.sign({ sub }, { secret: 'x'.repeat(32), audience: CLIENT_ID });
    await http.post('/auth/customer/google').send({ idToken: forged }).expect(401);
    // Imzo boshqa kalit bilan / payload o'zgartirilgan
    const [h, , sig] = idToken(sub).split('.');
    const tampered = Buffer.from(
      JSON.stringify({ sub: 'hacker', aud: CLIENT_ID, iss: 'accounts.google.com', exp: 9e9 }),
    ).toString('base64url');
    await http
      .post('/auth/customer/google')
      .send({ idToken: `${h}.${tampered}.${sig}` })
      .expect(401);
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub, { kid: 'noma-lum' }) })
      .expect(401);

    const spy = vi.spyOn(google, 'clientIds', 'get').mockReturnValueOnce([]);
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub) })
      .expect(503);
    spy.mockReturnValue([CLIENT_ID]);

    const { login, password } = await createClubWithStaff(prisma, 'OWNER');
    const admin = await http.post('/auth/admin/login').send({ login, password }).expect(200);
    await http.get('/me').set(bearer(admin.body.accessToken)).expect(401);
  });

  it("Telegram bot orqali kirish: kutish → tasdiq → tokenlar bir marta; rad etish; noto'g'ri secret", async () => {
    const start = await http
      .post('/auth/customer/telegram/start')
      .send({ device: 'iPhone' })
      .expect(200);
    const { loginId, secret, code, botUrl } = start.body;
    expect(code).toMatch(/^\d{4}$/);
    expect(botUrl).toMatch(new RegExp('\\?start=login_' + loginId + '$'));

    const poll = () =>
      http.post('/auth/customer/telegram/poll').send({ loginId, secret }).expect(200);
    expect((await poll()).body).toEqual({ status: 'pending' });
    await expect(logins.describe(loginId)).resolves.toEqual({
      code,
      device: 'iPhone',
      intent: 'login',
    });

    const tgId = randomInt(1, 2 ** 47);
    await expect(logins.approve(loginId, { id: tgId, first_name: 'Vali' })).resolves.toBe(
      'approved',
    );
    await expect(logins.approve(loginId, { id: tgId })).resolves.toBe('expired');

    // Boshqa secret bilan olib bo'lmaydi
    await http
      .post('/auth/customer/telegram/poll')
      .send({ loginId, secret: 'x'.repeat(43) })
      .expect(200)
      .expect({ status: 'expired' });

    const done = await poll();
    expect(done.body).toMatchObject({
      status: 'approved',
      user: { hasTelegram: true, firstName: 'Vali' },
    });
    expect((await poll()).body).toEqual({ status: 'expired' });
    const me = await http.get('/me').set(bearer(done.body.accessToken)).expect(200);
    expect(me.body.telegramId).toBe(String(tgId));

    const s2 = await http.post('/auth/customer/telegram/start').send({}).expect(200);
    await expect(logins.reject(s2.body.loginId)).resolves.toBe(true);
    await http
      .post('/auth/customer/telegram/poll')
      .send({ loginId: s2.body.loginId, secret: s2.body.secret })
      .expect(200)
      .expect({ status: 'rejected' });
  });

  it("hisoblarni bog'lash: Telegram mijoziga Google, Google mijoziga Telegram; band bo'lsa — conflict", async () => {
    const tgId = randomInt(1, 2 ** 47);
    const tma = { Authorization: 'tma ' + buildInitData({ id: tgId, first_name: 'Sardor' }) };
    const sub = 'g-' + randomUUID();
    const linked = await http
      .post('/me/account/link/google')
      .set(tma)
      .send({ idToken: idToken(sub) })
      .expect(200);
    expect(linked.body).toMatchObject({ hasTelegram: true, hasGoogle: true });
    // Endi Google bilan kirish — o'sha hisob (o'sha hamyon)
    const viaGoogle = await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub) })
      .expect(200);
    expect(viaGoogle.body.user.id).toBe(linked.body.id);

    // Boshqa hisobdagi Google — 409
    const otherSub = 'g-' + randomUUID();
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(otherSub) })
      .expect(200);
    const tma2 = { Authorization: 'tma ' + buildInitData({ id: randomInt(1, 2 ** 47) }) };
    await http
      .post('/me/account/link/google')
      .set(tma2)
      .send({ idToken: idToken(otherSub) })
      .expect(409);

    // Google mijoziga Telegram ulash
    const g = await http
      .post('/auth/customer/google')
      .send({ idToken: idToken('g-' + randomUUID()) })
      .expect(200);
    const auth = bearer(g.body.accessToken);
    const start = await http.post('/me/account/link/telegram/start').set(auth).send({}).expect(200);
    await expect(logins.describe(start.body.loginId)).resolves.toMatchObject({ intent: 'link' });
    // Bog'lash so'rovini kirish so'rovi sifatida olib bo'lmaydi
    await http
      .post('/auth/customer/telegram/poll')
      .send({ loginId: start.body.loginId, secret: start.body.secret })
      .expect(200)
      .expect({ status: 'expired' });
    const newTg = randomInt(1, 2 ** 47);
    await expect(logins.approve(start.body.loginId, { id: newTg })).resolves.toBe('linked');
    const res = await http
      .post('/me/account/link/telegram/poll')
      .set(auth)
      .send({ loginId: start.body.loginId, secret: start.body.secret })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'linked',
      user: { hasTelegram: true, hasGoogle: true },
    });

    // Telegram allaqachon boshqa hisobda — conflict
    const g2 = await http
      .post('/auth/customer/google')
      .send({ idToken: idToken('g-' + randomUUID()) })
      .expect(200);
    const s2 = await http
      .post('/me/account/link/telegram/start')
      .set(bearer(g2.body.accessToken))
      .send({})
      .expect(200);
    await expect(logins.approve(s2.body.loginId, { id: tgId })).resolves.toBe('conflict');
    await http
      .post('/me/account/link/telegram/poll')
      .set(bearer(g2.body.accessToken))
      .send({ loginId: s2.body.loginId, secret: s2.body.secret })
      .expect(200)
      .expect({ status: 'conflict' });
  });

  it('Google hisobi "import qilingan mijoz" deb boshqa Telegram hisobiga o‘tkazilmaydi', async () => {
    const phone = '+99890' + String(randomInt(1_000_000, 9_999_999));
    const sub = 'g-' + randomUUID();
    await http
      .post('/auth/customer/google')
      .send({ idToken: idToken(sub) })
      .expect(200);
    await prisma.user.update({ where: { googleId: sub }, data: { phone } });
    const users = app.get(UsersService);
    const tgId = randomInt(1, 2 ** 47);
    await users.upsertFromTelegram({ id: tgId });
    await expect(users.setPhone(BigInt(tgId), phone)).resolves.toBe('taken');
    expect((await prisma.user.findUniqueOrThrow({ where: { googleId: sub } })).phone).toBe(phone);
  });
});
