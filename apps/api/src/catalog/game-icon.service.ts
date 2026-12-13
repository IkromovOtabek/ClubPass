import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { ASSET_BACKGROUND_PREFIX } from '@clubpass/shared';
import type { Env } from '../config/env';
import { REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { sniffImage } from '../clubs/club-assets.controller';
import { neonCover, normalizeCover } from './game-cover';

export type CoverSource = 'steam' | 'ai' | 'neon' | 'cache';

/** Topilgan/yasalgan muqova nom bo'yicha keshlanadi (OpenAI pulli — bir o'yinga bir marta) */
const COVER_CACHE_TTL_SEC = 30 * 24 * 3600;
const DOWNLOAD_LIMIT_BYTES = 8 * 1024 * 1024;
const STEAM_TIMEOUT_MS = 10_000;
const AI_TIMEOUT_MS = 120_000;

/** Solishtirish uchun: kichik harf, faqat harf/raqam */
export function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Qidiruv uchun nomni tozalaydi: qavs ichidagi izoh ("(Infinity)") va oxiridagi versiya
 * ("1.6", "v1.24") tashlanadi — Steam'da "Counter-Strike" deb turadi.
 */
export function cleanGameTitle(name: string): string {
  return name
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+v?\d+(\.\d+)+\s*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Steam natijasi shu o'yinmi: nomlar teng yoki biri ikkinchisining boshi (≥ 60% uzunlik).
 * Qolgan qism raqam yoki rim raqami bilan boshlansa — bu boshqa qism (Counter-Strike ≠ Counter-Strike 2).
 */
export function steamNameMatches(query: string, candidate: string): boolean {
  const a = normTitle(query);
  const b = normTitle(candidate);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (!long.startsWith(short) || short.length / long.length < 0.6) return false;
  const rest = long.slice(short.length);
  // Raqam — davomi; faqat yil (Most Wanted 2005) qo'shimchasi bir xil o'yin
  if (/^\d/.test(rest) && !/^(19|20)\d\d$/.test(rest)) return false;
  // Rim raqami ("ii", "iv") — so'z chegarasini asl nomdan tekshiramiz
  const longRaw = (a.length <= b.length ? candidate : query).toLowerCase();
  const tail = longRaw.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').pop() ?? '';
  const shortTail = (a.length <= b.length ? query : candidate)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .pop();
  return !(tail !== shortTail && /^(i{1,3}|iv|v|vi{1,3}|ix|x)$/.test(tail));
}

/**
 * Rasmi yo'q o'yinlarga muqova qo'yadi: 1) Steam do'koni (kalitsiz), 2) OpenAI rasm yasash
 * (`OPENAI_API_KEY` bo'lsa), 3) neon muqova (har doim ishlaydi). Natija `ClubAsset`
 * (GAME_ICON) sifatida saqlanadi — admin keyin o'zi almashtirishi mumkin.
 * Ish fonda; bir klub uchun bir vaqtda bitta yugurish.
 */
@Injectable()
export class GameIconService {
  private readonly logger = new Logger(GameIconService.name);
  private readonly running = new Map<string, Promise<number>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Fonda ishga tushiradi (javobni kutmaydi) */
  fillMissingInBackground(clubId: string): void {
    this.fillMissing(clubId).catch((err: unknown) =>
      this.logger.warn("O'yin rasmlari: " + (err as Error).message),
    );
  }

  /** Klubdagi rasmsiz o'yinlarga muqova qo'yadi; nechta qo'yilganini qaytaradi */
  fillMissing(clubId: string): Promise<number> {
    const current = this.running.get(clubId);
    if (current) return current;
    const run = this.run(clubId).finally(() => this.running.delete(clubId));
    this.running.set(clubId, run);
    return run;
  }

  private async run(clubId: string): Promise<number> {
    const games = await this.prisma.game.findMany({
      where: { clubId, iconUrl: null },
      select: { id: true, name: true },
      orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }],
      take: 500,
    });
    let done = 0;
    for (const g of games) {
      const cover = await this.coverFor(g.name);
      if (await this.attach(clubId, g.id, cover.data)) done++;
      // Har bir nechta o'yinda agentlar yangilanadi — hammasi tugashini kutmasin
      if (done > 0 && done % 10 === 0) this.catalog.changed(clubId);
    }
    if (done % 10 !== 0) this.catalog.changed(clubId);
    if (done > 0) this.logger.log(`O'yin rasmlari: ${done} ta qo'yildi (klub ${clubId})`);
    return done;
  }

  /** Nom bo'yicha muqova (kesh → Steam → AI → neon) */
  async coverFor(name: string): Promise<{ data: Buffer; source: CoverSource }> {
    const online = this.config.get('GAME_ICON_ONLINE', { infer: true }) === 'true';
    const key = 'gamecover:' + createHash('sha256').update(normTitle(name)).digest('hex');
    if (online) {
      const cached = await this.redis.getBuffer(key).catch(() => null);
      if (cached && cached.length > 0) {
        return { data: cached, source: 'cache' };
      }
    }
    if (online) {
      const steam = await this.fromSteam(name).catch((err: unknown) => {
        this.logger.warn(`Steam rasmi (${name}): ${(err as Error).message}`);
        return null;
      });
      if (steam) {
        await this.redis.set(key, steam, 'EX', COVER_CACHE_TTL_SEC).catch(() => undefined);
        return { data: steam, source: 'steam' };
      }
      const ai = await this.fromOpenAi(name).catch((err: unknown) => {
        this.logger.warn(`AI rasm (${name}): ${(err as Error).message}`);
        return null;
      });
      if (ai) {
        await this.redis.set(key, ai, 'EX', COVER_CACHE_TTL_SEC).catch(() => undefined);
        return { data: ai, source: 'ai' };
      }
    }
    return { data: await neonCover(name), source: 'neon' };
  }

  /** Rasmni o'yinga biriktiradi — faqat hali rasmi yo'q bo'lsa (admin ulgurib qo'ygan bo'lsa tegmaydi) */
  private async attach(clubId: string, gameId: string, data: Buffer): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'GAME_ICON',
          mime: sniffImage(data) ?? 'image/jpeg',
          size: data.length,
          data: new Uint8Array(data),
        },
        select: { id: true },
      });
      const res = await tx.game.updateMany({
        where: { id: gameId, clubId, iconUrl: null },
        data: { iconUrl: ASSET_BACKGROUND_PREFIX + asset.id },
      });
      if (res.count === 0) {
        await tx.clubAsset.delete({ where: { id: asset.id } });
        return false;
      }
      return true;
    });
  }

  // ---------------- Steam ----------------

  private async fromSteam(name: string): Promise<Buffer | null> {
    const term = cleanGameTitle(name) || name;
    const url =
      'https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=' +
      encodeURIComponent(term);
    const res = await fetch(url, { signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) });
    if (!res.ok) throw new Error('qidiruv HTTP ' + res.status);
    const body = (await res.json()) as { items?: { id: number; name: string }[] };
    const items = body.items ?? [];
    // Aniq mos kelgani ustun (qidiruv birinchi bo'lib mashhur davomini beradi)
    const hit =
      items.find((i) => normTitle(i.name) === normTitle(term)) ??
      items.find((i) => steamNameMatches(term, i.name));
    if (!hit) return null;
    const id = String(hit.id);
    const candidates = [
      `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900_2x.jpg`,
      `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`,
    ];
    for (const c of candidates) {
      const img = await this.download(c);
      if (img) return img;
    }
    // Yangi o'yinlarda tik rasm nomi xeshli — appdetails'dagi gorizontal header
    const det = await fetch(
      `https://store.steampowered.com/api/appdetails?filters=basic&appids=${id}`,
      { signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) },
    );
    if (!det.ok) return null;
    const json = (await det.json()) as Record<string, { data?: { header_image?: string } }>;
    const header = json[id]?.data?.header_image;
    return header ? this.download(header) : null;
  }

  private async download(url: string): Promise<Buffer | null> {
    if (!/^https:\/\//.test(url)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) });
    if (!res.ok) return null;
    if (!(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > DOWNLOAD_LIMIT_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > DOWNLOAD_LIMIT_BYTES) return null;
    return (await normalizeCover(buf))?.data ?? null;
  }

  // ---------------- OpenAI ----------------

  private async fromOpenAi(name: string): Promise<Buffer | null> {
    const apiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    if (!apiKey) return null;
    const model = this.config.get('OPENAI_IMAGE_MODEL', { infer: true });
    const dalle = model.startsWith('dall-e');
    const prompt =
      `Vertical poster-style cover art for the PC video game "${name}". ` +
      'High-detail key art matching the genre and setting of the game, cinematic lighting, ' +
      'vivid colors. Do not include any text, letters, logos or watermarks.';
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        dalle
          ? { model, prompt, n: 1, size: '1024x1792', response_format: 'b64_json' }
          : { model, prompt, n: 1, size: '1024x1536', quality: 'medium', output_format: 'jpeg' },
      ),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(`OpenAI HTTP ${res.status}: ${err?.error?.message ?? ''}`.slice(0, 300));
    }
    const body = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) return null;
    return (await normalizeCover(Buffer.from(b64, 'base64')))?.data ?? null;
  }
}
