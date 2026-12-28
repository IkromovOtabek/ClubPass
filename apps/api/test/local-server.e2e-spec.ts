import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import type { LocalServerStatus } from '@clubpass/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ClockService } from '../src/infra/infra.module';
import { signLicense } from '../src/local/license';
import { LICENSE_PUBLIC_KEY, LocalService } from '../src/local/local.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { createClubWithStaff } from './factories';

const DAY = 86_400_000;
const pair = generateKeyPairSync('ed25519');
const PRIVATE = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const STRANGER = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

class FakeClock extends ClockService {
  offset = 0;
  override now(): Date {
    return new Date(Date.now() + this.offset);
  }
}

describe('Lokal server va oflayn litsenziya (e2e)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'clubpass-local-'));
  const apps: INestApplication[] = [];
  let clock: FakeClock;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let local: LocalService;

  async function start(env: Record<string, string | boolean>) {
    clock = new FakeClock();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(LICENSE_PUBLIC_KEY)
      .useValue(PUBLIC)
      .compile();
    const app = moduleRef.createNestApplication();
    setupApp(app);
    // Env AppModule yuklanganda o'qib bo'linadi — rejim init'dan oldin shu yerda almashtiriladi
    const config = app.get(ConfigService);
    for (const [k, v] of Object.entries(env)) config.set(k, v);
    await app.init();
    apps.push(app);
    prisma = app.get(PrismaService);
    local = app.get(LocalService);
    http = request(app.getHttpServer());
  }

  async function login(role: 'OWNER' | 'CASHIER') {
    const s = await createClubWithStaff(prisma, role);
    const res = await http
      .post('/auth/admin/login')
      .send({ login: s.login, password: s.password })
      .expect(200);
    return { clubId: s.club.id, auth: { Authorization: 'Bearer ' + res.body.accessToken } };
  }

  const status = async () =>
    (await http.get('/local/status').expect(200)).body as LocalServerStatus;
  const license = (serverId: string, days: number, key = PRIVATE) =>
    signLicense(
      {
        serverId,
        club: 'Arena',
        issuedAt: clock.now().toISOString(),
        expiresAt: new Date(clock.now().getTime() + days * DAY).toISOString(),
      },
      key,
    );

  afterAll(async () => {
    // Oflayn rejim boshqa testlarning klublarini ham bloklaydi — toza holat qaytariladi
    await prisma?.club.updateMany({ data: { status: 'ACTIVE' } });
    for (const app of apps) await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('bulut: super admin klubni oflaynga o‘tkazib, litsenziya chiqaradi', async () => {
    writeFileSync(path.join(dir, 'key.pem'), PRIVATE);
    await start({ OFFLINE_MODE: false, LICENSE_PRIVATE_KEY_FILE: path.join(dir, 'key.pem') });
    expect(await status()).toEqual({
      offline: false,
      agentUrl: null,
      cloudLinked: false,
      serverId: null,
      clubName: null,
      computerName: null,
      license: null,
    });

    const owner = await login('OWNER');
    const body = { serverId: 'K7QM-2RXD-9HTA', until: '2099-12-31' };
    const url = '/platform/clubs/' + owner.clubId;
    await http
      .post(url + '/license')
      .set(owner.auth)
      .send(body)
      .expect(403);
    await http
      .post('/local/license')
      .set(owner.auth)
      .send({ key: 'x'.repeat(30) })
      .expect(404);

    const root = await login('OWNER');
    const me = await prisma.staff.findFirstOrThrow({ where: { clubId: root.clubId } });
    await prisma.user.update({ where: { id: me.userId }, data: { isSuperAdmin: true } });
    await http
      .post(url + '/license')
      .set(root.auth)
      .send(body)
      .expect(409);
    const patched = await http.patch(url).set(root.auth).send({ hosting: 'OFFLINE' }).expect(200);
    expect(patched.body.hosting).toBe('OFFLINE');
    await http
      .post(url + '/license')
      .set(root.auth)
      .send({ ...body, serverId: 'xx' })
      .expect(400);
    await http
      .post(url + '/license')
      .set(root.auth)
      .send({ ...body, until: '2020-01-01' })
      .expect(400);
    const res = await http
      .post(url + '/license')
      .set(root.auth)
      .send(body)
      .expect(200);
    expect(res.body.key).toMatch(/^CPL1\./);
    const club = await prisma.club.findUniqueOrThrow({ where: { id: owner.clubId } });
    expect(club.localServerId).toBe(body.serverId);
    expect(
      await prisma.auditLog.count({
        where: { clubId: owner.clubId, action: 'platform.issueLicense' },
      }),
    ).toBe(1);

    const login2 = 'off-' + randomUUID().slice(0, 8);
    const created = await http
      .post('/platform/clubs')
      .set(root.auth)
      .send({
        clubName: 'Oflayn klub',
        firstName: 'Ali',
        phone: '+998901234567',
        login: login2,
        password: 'parol-12345',
        status: 'ACTIVE',
        hosting: 'OFFLINE',
      })
      .expect(201);
    expect(created.body.hosting).toBe('OFFLINE');
  });

  it('lokal server: kalitsiz bloklangan, to‘g‘ri kalit ochadi, muddat tugasa yopiladi', async () => {
    await start({
      OFFLINE_MODE: true,
      LOCAL_DATA_DIR: dir,
      LOCAL_SERVER_URL: 'http://192.168.1.10:4000',
    });
    const before = await status();
    expect(before).toMatchObject({
      offline: true,
      agentUrl: 'http://192.168.1.10:4000',
      license: { state: 'NONE' },
    });
    const id = before.serverId!;
    expect(id).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const owner = await login('OWNER');
    const cashier = await login('CASHIER');
    await local.refresh();
    await http.get(`/clubs/${owner.clubId}/zones`).set(owner.auth).expect(403);
    const oldest = await prisma.club.findFirstOrThrow({ orderBy: { createdAt: 'asc' } });
    expect(await status()).toMatchObject({ clubName: oldest.name, computerName: hostname() });

    const install = (key: string, auth = owner.auth) =>
      http.post('/local/license').set(auth).send({ key });
    await http
      .post('/local/license')
      .send({ key: license(id, 30) })
      .expect(401);
    await install(license(id, 30), cashier.auth).expect(403);
    await install(license(id, 30, STRANGER)).expect(400);
    await install(license('AAAA-BBBB-CCCC', 30)).expect(400);
    await install(license(id, -1)).expect(400);

    // Bloklangan klub egasi ham kalit kirita oladi; qator uzilishi xalaqit bermaydi
    const key = license(id, 30);
    const ok = await install(key.slice(0, 50) + '\n ' + key.slice(50)).expect(200);
    expect(ok.body.license.state).toBe('VALID');
    await http.get(`/clubs/${owner.clubId}/zones`).set(owner.auth).expect(200);

    clock.offset = 31 * DAY;
    await local.refresh();
    expect((await status()).license!.state).toBe('EXPIRED');
    expect((await prisma.club.findUniqueOrThrow({ where: { id: owner.clubId } })).status).toBe(
      'SUSPENDED',
    );

    // Soatni orqaga surish muddatni tiklamaydi
    clock.offset = 0;
    await local.refresh();
    expect((await status()).license!.state).toBe('CLOCK');
    expect((await prisma.club.findUniqueOrThrow({ where: { id: owner.clubId } })).status).toBe(
      'SUSPENDED',
    );

    // Yangi kalit hisobni hozirgi vaqtdan boshlaydi
    expect((await install(license(id, 365)).expect(200)).body.license.state).toBe('VALID');

    // Klub bor — ikkinchi marta o'zi ro'yxatdan o'tib sinov olib bo'lmaydi
    expect((await http.get('/auth/registration').expect(200)).body.enabled).toBe(false);
  });

  it('server kodi va litsenziya qayta ishga tushganda saqlanadi', async () => {
    const id = (await status()).serverId;
    await start({ OFFLINE_MODE: true, LOCAL_DATA_DIR: dir });
    expect(await status()).toMatchObject({ serverId: id, license: { state: 'VALID' } });
  });
});
