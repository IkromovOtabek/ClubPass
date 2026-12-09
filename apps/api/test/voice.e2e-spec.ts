import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';
import { findAudioUrl } from '../src/voice/voice.service';
import { createClubWithStaff } from './factories';

describe('Admin ovozli xabarlari — UzbekVoice (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const realFetch = globalThis.fetch;
  const prevKey = process.env.UZBEKVOICE_API_KEY;
  const ttsCalls: { url: string; body: unknown; auth: string | null }[] = [];

  beforeAll(async () => {
    process.env.UZBEKVOICE_API_KEY = 'test-uzbekvoice-key';
    // Tashqi xizmat soxta: JSON'da havola, keyin audio fayl
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/tts')) {
        ttsCalls.push({
          url,
          body: JSON.parse(String(init?.body)),
          auth: new Headers(init?.headers).get('authorization'),
        });
        return Response.json({ status: 'SUCCESS', result: { url: 'https://cdn.test/a.mp3' } });
      }
      if (url === 'https://cdn.test/a.mp3') {
        return new Response(Buffer.from('ID3-fake-mp3'), {
          headers: { 'content-type': 'audio/mpeg' },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    if (prevKey === undefined) delete process.env.UZBEKVOICE_API_KEY;
    else process.env.UZBEKVOICE_API_KEY = prevKey;
    await app?.close();
  });

  async function login(role: 'OWNER' | 'CASHIER') {
    const s = await createClubWithStaff(prisma, role);
    const res = await http
      .post('/auth/admin/login')
      .send({ login: s.login, password: s.password })
      .expect(200);
    return {
      clubId: s.club.id,
      auth: { Authorization: 'Bearer ' + (res.body.accessToken as string) },
    };
  }

  it("tayyor ibora audio bo'lib qaytadi va keshlanadi; kassir ham oladi", async () => {
    const { clubId, auth } = await login('CASHIER');
    const n = 9000 + Math.floor(Math.random() * 999);
    await http.get(`/clubs/${clubId}/voice/pcOn?n=${n}`).expect(401);
    expect((await http.get(`/clubs/${clubId}/voice`).set(auth).expect(200)).body).toEqual({
      enabled: true,
    });

    const before = ttsCalls.length;
    const res = await http
      .get(`/clubs/${clubId}/voice/pcOn?n=${n}`)
      .set(auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(Buffer.from(res.body as Buffer).toString()).toBe('ID3-fake-mp3');
    expect(ttsCalls.length).toBe(before + 1);
    expect(ttsCalls.at(-1)).toMatchObject({
      auth: 'test-uzbekvoice-key',
      body: { text: `${n}-kompyuter yoqildi`, model: 'lola' },
    });

    // Ikkinchi marta — Redis keshidan, tashqi chaqiruvsiz
    await http.get(`/clubs/${clubId}/voice/pcOn?n=${n}`).set(auth).expect(200);
    expect(ttsCalls.length).toBe(before + 1);
  });

  it("ixtiyoriy matn yo'q: noma'lum tur va noto'g'ri raqam — 400; boshqa klub — 403", async () => {
    const { clubId, auth } = await login('OWNER');
    const other = await login('OWNER');
    await http.get(`/clubs/${clubId}/voice/hello`).set(auth).expect(400);
    await http.get(`/clubs/${clubId}/voice/order?n=0`).set(auth).expect(400);
    await http.get(`/clubs/${clubId}/voice/order?n=abc`).set(auth).expect(400);
    await http.get(`/clubs/${other.clubId}/voice/order?n=1`).set(auth).expect(403);
  });
});

describe('findAudioUrl', () => {
  it('turli javob shakllaridan https havolani topadi', () => {
    expect(findAudioUrl({ result: { url: 'https://x/a.wav' } })).toBe('https://x/a.wav');
    expect(findAudioUrl({ audio_url: 'https://x/b.mp3' })).toBe('https://x/b.mp3');
    expect(findAudioUrl({ data: { result: { file: 'https://x/c.wav' } } })).toBe('https://x/c.wav');
    expect(findAudioUrl({ url: 'http://x/insecure.wav' })).toBeNull();
    expect(findAudioUrl({ status: 'FAILED' })).toBeNull();
  });
});
