import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ClubStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { Jimp } from 'jimp';
import { ASSET_BACKGROUND_PREFIX, GAME_ICON_TINY_PX } from '@clubpass/shared';
import type { Env } from '../config/env';
import { REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { sniffImage } from '../clubs/club-assets.controller';
import { neonCover, normalizeCover } from './game-cover';

/** Avtomatik topilgan muqova manbasi (`Game.iconSource`) */
export type CoverSource = 'STEAM' | 'STEAMGRIDDB' | 'WIKIPEDIA' | 'AI' | 'NEON';
/** Admin qo'ygan rasm — avtomatik almashtirilmaydi */
export const MANUAL_ICON_SOURCES = ['UPLOAD', 'URL'] as const;

/** Topilgan/yasalgan muqova nom bo'yicha keshlanadi (OpenAI pulli — bir o'yinga bir marta) */
const COVER_CACHE_TTL_SEC = 30 * 24 * 3600;
const DOWNLOAD_LIMIT_BYTES = 8 * 1024 * 1024;
const STEAM_TIMEOUT_MS = 10_000;
const AI_TIMEOUT_MS = 120_000;
/** Karta tik (2:3); eni shundan kichik yoki gorizontal rasm "past sifatli" */
const GOOD_COVER_MIN_W = 600;
const PORTRAIT_MAX_RATIO = 0.8;
const SGDB_API = 'https://www.steamgriddb.com/api/v2';
const WIKI_API = 'https://en.wikipedia.org/w/api.php';
/** Wikipedia so'rovlari orasidagi oraliq (anonim API tez so'rovlarni 429 bilan rad etadi) */
const WIKI_GAP_MS = 1500;
/** Wikipedia qutisi rasmi shundan tor bo'lsa — logo, muqova emas */
const WIKI_MIN_W = 200;
/** SteamGridDB tik muqova o'lchamlari (afzallik tartibida) */
const SGDB_DIMENSIONS = '600x900,660x930,342x482';
/** Avtomatik yugurish: API ishga tushgach shuncha kutadi (start yuklamasi o'tsin) */
const AUTO_FIRST_DELAY_MS = 2 * 60_000;
/** Bir nechta API instansiyasida ham bir oraliqda bitta yugurish */
const AUTO_LOCK_KEY = 'gameicons:auto';

export interface CoverDims {
  w: number;
  h: number;
}

/** Yuklangan rasm dastur ikonkasi o'lchamidami (kartada xira) */
export function isTinyIcon(d: CoverDims): boolean {
  return d.w < GAME_ICON_TINY_PX && d.h < GAME_ICON_TINY_PX;
}

/**
 * Kichik ikonka shu hajmdan (bayt) oshmaydi — kattaroq faylni o'qib o'lchash shart emas
 * (200×200 PNG/JPEG odatda bundan kichik; har yugurishda katta rasmlarni ochmaymiz).
 */
const TINY_ICON_MAX_BYTES = 96 * 1024;

/** Muqova kartaga mosmi: yetarli tiniq va tik */
export function isGoodCover(d: CoverDims): boolean {
  return d.w >= GOOD_COVER_MIN_W && d.h > 0 && d.w / d.h <= PORTRAIT_MAX_RATIO;
}

/**
 * Yangi muqova eskisidan yaxshiroqmi. Neon hech qachon "yaxshiroq" emas; AI va neon o'rnini
 * haqiqiy muqova (Steam/SteamGridDB) oladi; haqiqiy muqovalar orasida — tik va tiniqrog'i.
 */
export function isBetterCover(
  old: { source: CoverSource; dims: CoverDims | null },
  next: { source: CoverSource; dims: CoverDims },
): boolean {
  if (next.source === 'NEON') return false;
  if (!realCover(old.source))
    return realCover(next.source) || (old.source === 'NEON' && next.source === 'AI');
  if (!realCover(next.source)) return false;
  if (!old.dims) return isGoodCover(next.dims);
  const oldGood = isGoodCover(old.dims);
  const nextGood = isGoodCover(next.dims);
  if (oldGood !== nextGood) return nextGood;
  return nextGood && next.dims.w > old.dims.w;
}

/** Haqiqiy (o'yinning o'z) muqovasi — AI yoki neon emas */
function realCover(s: CoverSource): boolean {
  return s === 'STEAM' || s === 'STEAMGRIDDB' || s === 'WIKIPEDIA';
}

const ROMAN_OR_NUMBER = /^(\d+|i{1,3}|iv|v|vi{1,3}|ix|x)$/;

function titleWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Wikipedia maqolasi shu o'yinmi. Sarlavhadagi aniqlashtirish ("(2005 video game)") tashlanadi.
 * Mos: Steam qoidasi bo'yicha, yoki maqola so'zlari nomda bor va nomda bitta ortiqcha so'z
 * ("Call of Duty 6: Modern Warfare 2" ↔ "Call of Duty: Modern Warfare 2"), yoki nom so'zlari maqolada
 * bor va ortiqchasi ≤ 3 ta raqam bo'lmagan so'z ("Red Alert 2" ↔ "Command & Conquer: Red Alert 2").
 */
export function wikiTitleMatches(query: string, title: string): boolean {
  const t = stripWikiQualifier(title);
  if (steamNameMatches(query, t)) return true;
  const q = titleWords(query);
  const w = titleWords(t);
  if (!q.length || !w.length) return false;
  const qs = new Set(q);
  const ws = new Set(w);
  const missingInQuery = [...ws].filter((x) => !qs.has(x));
  const extraInQuery = [...qs].filter((x) => !ws.has(x));
  if (missingInQuery.length === 0 && extraInQuery.length <= 1 && ws.size >= 2) return true;
  return (
    extraInQuery.length === 0 &&
    missingInQuery.length <= 3 &&
    !missingInQuery.some((x) => ROMAN_OR_NUMBER.test(x))
  );
}

/** Wikipedia qisqa tavsifi o'yin maqolasiniki ("2003 video game"), servis/seriya/kompaniya emas */
export function isGameArticle(shortDesc: string): boolean {
  return (
    /\bgames?\b/i.test(shortDesc) &&
    !/\b(service|company|engine|console|series|developer|publisher|franchise|distribution|list)\b/i.test(
      shortDesc,
    )
  );
}

/** Maqola nomidan aniqlashtirish qavsi: "WALL-E (video game)" → "WALL-E" */
function stripWikiQualifier(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/, '');
}

function wikiImage(p: { pageprops?: Record<string, string> }): string | undefined {
  return p.pageprops?.page_image ?? p.pageprops?.page_image_free;
}

export interface SgdbGrid {
  url: string;
  width: number;
  height: number;
  score?: number;
  nsfw?: boolean;
  humor?: boolean;
}

/** SteamGridDB natijalaridan eng yaxshisi: tik, tiniq, ko'p ovoz olgan (nsfw/hazil emas) */
export function pickGrid(grids: SgdbGrid[]): SgdbGrid | null {
  const ok = grids.filter(
    (g) => !g.nsfw && !g.humor && /^https:\/\//.test(g.url) && g.width > 0 && g.height > g.width,
  );
  ok.sort(
    (a, b) =>
      Number(isGoodCover({ w: b.width, h: b.height })) -
        Number(isGoodCover({ w: a.width, h: a.height })) ||
      (b.score ?? 0) - (a.score ?? 0) ||
      b.width - a.width,
  );
  return ok[0] ?? null;
}

/** Solishtirish uchun: kichik harf, faqat harf/raqam */
export function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Qidiruv uchun nomni tozalaydi: qavs ichidagi izoh ("(Infinity)"), oxiridagi versiya
 * ("1.6", "v1.24") va qayta nashr belgisi ("HD", "Remastered") tashlanadi — Steam'da "Counter-Strike" deb turadi.
 */
export function cleanGameTitle(name: string): string {
  return (
    name
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/\s+v?\d+(\.\d+)+\s*$/i, ' ')
      // Qayta nashr belgisi — do'kon/maqola asl nom bilan turadi ("... Wolfenstein HD")
      .replace(/\s+(HD|Remastered|GOTY|Deluxe)\s*$/i, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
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
  const isYear = /^(19|20)\d\d$/.test(rest);
  if (/^\d/.test(rest) && !isYear) return false;
  // Qisqa (1–2 so'z) nomning davomi — ko'pincha boshqa o'yin (Battle Tanks ≠ Battle Tanks Online)
  const shortRaw = a.length <= b.length ? query : candidate;
  if (!isYear && shortRaw.split(/[^\p{L}\p{N}]+/u).filter(Boolean).length <= 2) return false;
  // Rim raqami ("ii", "iv") — so'z chegarasini asl nomdan tekshiramiz
  const longRaw = (a.length <= b.length ? candidate : query).toLowerCase();
  const tail =
    longRaw
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .split(' ')
      .pop() ?? '';
  const shortTail = (a.length <= b.length ? query : candidate)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .pop();
  return !(tail !== shortTail && /^(i{1,3}|iv|v|vi{1,3}|ix|x)$/.test(tail));
}

/**
 * O'yin rasmlari agenti. Rasmi yo'q o'yinga muqova qo'yadi va avtomatik qo'yilgan past sifatli
 * rasmni (neon, AI, kichik yoki gorizontal) yaxshisiga almashtiradi. Manbalar sifat tartibida:
 * Steam 600×900 (yuqori sifatli, `_2x`) → SteamGridDB (`STEAMGRIDDB_API_KEY`) → Steam 600×900 / gorizontal sarlavha →
 * Wikipedia quti muqovasi (kalitsiz, eski o'yinlar) → OpenAI (`OPENAI_API_KEY`) → neon. Admin havola bergan rasm (URL) va yuklagan rasm (UPLOAD)
 * almashtirilmaydi — faqat yuklangani kichik dastur ikonkasi bo'lsa (`isTinyIcon`) haqiqiy muqova qo'yiladi. Natija `ClubAsset` (GAME_ICON); ish fonda, klub uchun bir vaqtda bitta yugurish.
 */
@Injectable()
export class GameIconService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GameIconService.name);
  private readonly running = new Map<string, Promise<number>>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Rasmlar agenti tugmasiz ham ishlaydi: ishga tushgach 2 daqiqada, keyin har GAME_ICONS_AUTO_HOURS soatda */
  onModuleInit(): void {
    const hours = this.config.get('GAME_ICONS_AUTO_HOURS', { infer: true });
    if (!hours) return;
    const run = () =>
      void this.autoImproveAll(Math.round(hours * 3600)).catch((err: unknown) =>
        this.logger.warn("O'yin rasmlari (avtomatik): " + (err as Error).message),
      );
    const first = setTimeout(run, AUTO_FIRST_DELAY_MS);
    const every = setInterval(run, hours * 3600_000);
    first.unref();
    every.unref();
    this.timers = [first, every];
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /**
   * Tekshirish kerak bo'lgan o'yinlari bor klublarda rasmlarni qo'yadi/yaxshilaydi: rasmsiz, manbasi
   * aniqlanmagan (eski) yoki avtomatik past sifatli (neon/AI). Admin qo'ygani (UPLOAD/URL) va yaxshi
   * Steam muqovasi tegilmaydi. Redis qulfi (`lockSec`) — oraliqda bir marta. Nechta klub ko'rilganini qaytaradi.
   */
  async autoImproveAll(lockSec: number): Promise<number> {
    const locked = await this.redis.set(AUTO_LOCK_KEY, '1', 'EX', Math.max(60, lockSec - 60), 'NX');
    if (locked !== 'OK') return 0;
    const clubs = await this.prisma.club.findMany({
      where: {
        status: { not: ClubStatus.SUSPENDED },
        games: {
          some: {
            OR: [
              { iconUrl: null },
              { iconSource: null },
              { iconSource: { in: ['NEON', 'AI'] satisfies CoverSource[] } },
              // yuklangan rasm — kichik ikonka bo'lsa almashtiriladi (upgrade tekshiradi)
              { iconSource: 'UPLOAD' },
            ],
          },
        },
      },
      select: { id: true },
    });
    let changed = 0;
    for (const c of clubs) {
      try {
        changed += await this.improve(c.id);
      } catch (err) {
        this.logger.warn(`O'yin rasmlari (klub ${c.id}): ${(err as Error).message}`);
      }
    }
    if (clubs.length) {
      this.logger.log(
        `O'yin rasmlari avtomatik: ${clubs.length} klub, ${changed} ta rasm yangilandi`,
      );
    }
    return clubs.length;
  }

  /** Fonda ishga tushiradi (javobni kutmaydi) */
  fillMissingInBackground(clubId: string): void {
    this.fillMissing(clubId).catch((err: unknown) =>
      this.logger.warn("O'yin rasmlari: " + (err as Error).message),
    );
  }

  /** Rasmsizlarga muqova + avtomatik rasmlarni yaxshilash (fonda) */
  improveInBackground(clubId: string): void {
    this.improve(clubId).catch((err: unknown) =>
      this.logger.warn("O'yin rasmlarini yaxshilash: " + (err as Error).message),
    );
  }

  /** Klubdagi rasmsiz o'yinlarga muqova qo'yadi; nechta qo'yilganini qaytaradi */
  fillMissing(clubId: string): Promise<number> {
    return this.once('fill:' + clubId, () => this.run(clubId, false));
  }

  /** Rasmsizlar va almashtirish mumkin bo'lgan avtomatik rasmlar; nechtasi o'zgarganini qaytaradi */
  improve(clubId: string): Promise<number> {
    return this.once('improve:' + clubId, () => this.run(clubId, true));
  }

  /** Avtomatik tekshiriladigan o'yinlar soni (admin qo'ygan rasmlardan tashqari) */
  countCheckable(clubId: string): Promise<number> {
    return this.prisma.game.count({
      where: {
        clubId,
        OR: [{ iconSource: null }, { iconSource: { notIn: [...MANUAL_ICON_SOURCES] } }],
      },
    });
  }

  private once(key: string, fn: () => Promise<number>): Promise<number> {
    const current = this.running.get(key);
    if (current) return current;
    const run = fn().finally(() => this.running.delete(key));
    this.running.set(key, run);
    return run;
  }

  private async run(clubId: string, improve: boolean): Promise<number> {
    const games = await this.prisma.game.findMany({
      where: improve
        ? {
            clubId,
            OR: [
              { iconSource: null },
              { iconSource: { notIn: [...MANUAL_ICON_SOURCES] } },
              { iconSource: 'UPLOAD' },
            ],
          }
        : { clubId, iconUrl: null },
      select: { id: true, name: true, iconUrl: true, iconSource: true },
      orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }],
      take: 500,
    });
    let done = 0;
    for (const g of games) {
      const changed = g.iconUrl
        ? await this.upgrade(clubId, g.id, g.name, g.iconUrl, g.iconSource)
        : await this.attach(clubId, g.id, null, await this.coverFor(g.name));
      if (changed) done++;
      // Har bir nechta o'yinda agentlar yangilanadi — hammasi tugashini kutmasin
      if (changed && done % 10 === 0) this.catalog.changed(clubId);
    }
    if (done % 10 !== 0) this.catalog.changed(clubId);
    if (done > 0)
      this.logger.log(`O'yin rasmlari: ${done} ta qo'yildi/yaxshilandi (klub ${clubId})`);
    return done;
  }

  /** Mavjud rasmni yaxshirog'iga almashtiradi (faqat avtomatik qo'yilgan bo'lsa) */
  private async upgrade(
    clubId: string,
    gameId: string,
    name: string,
    iconUrl: string,
    iconSource: string | null,
  ): Promise<boolean> {
    const assetId = iconUrl.startsWith(ASSET_BACKGROUND_PREFIX)
      ? iconUrl.slice(ASSET_BACKGROUND_PREFIX.length)
      : null;
    // Tashqi havola — admin qo'ygan
    if (!assetId) {
      if (iconSource === null) await this.markSource(gameId, iconUrl, 'URL');
      return false;
    }
    // Admin yuklagani: faqat kichik dastur ikonkasi bo'lsa (kartada xira) — haqiqiy muqova bilan almashadi
    if (iconSource === 'UPLOAD')
      return this.replaceTinyUpload(clubId, gameId, name, iconUrl, assetId);
    const asset = await this.prisma.clubAsset.findFirst({
      where: { id: assetId, clubId },
      select: { data: true },
    });
    if (!asset) return false;
    const data = Buffer.from(asset.data);
    let source = iconSource as CoverSource | 'UPLOAD' | 'URL' | null;
    if (source === null) {
      source = await this.classifyLegacy(name, data);
      await this.markSource(gameId, iconUrl, source);
    }
    if (source === 'UPLOAD') return this.replaceTinyUpload(clubId, gameId, name, iconUrl, assetId);
    if (source === 'URL') return false;
    const old = { source, dims: await coverDims(data) };
    if (old.source !== 'NEON' && old.source !== 'AI' && old.dims && isGoodCover(old.dims)) {
      return false;
    }
    const next = await this.coverFor(name);
    const dims = await coverDims(next.data);
    if (!dims || !isBetterCover(old, { source: next.source, dims })) return false;
    return this.attach(clubId, gameId, iconUrl, next);
  }

  /**
   * Yuklangan kichik ikonka (< GAME_ICON_TINY_PX): topilgan Steam/SteamGridDB/AI muqovasi bilan
   * almashtiriladi. Neon qo'yilmaydi — tanish ikonka nomli neon kartadan yomonroq emas.
   */
  private async replaceTinyUpload(
    clubId: string,
    gameId: string,
    name: string,
    iconUrl: string,
    assetId: string,
  ): Promise<boolean> {
    const meta = await this.prisma.clubAsset.findFirst({
      where: { id: assetId, clubId },
      select: { size: true },
    });
    if (!meta || meta.size > TINY_ICON_MAX_BYTES) return false;
    const asset = await this.prisma.clubAsset.findUniqueOrThrow({
      where: { id: assetId },
      select: { data: true },
    });
    const dims = await coverDims(Buffer.from(asset.data));
    if (!dims || !isTinyIcon(dims)) return false;
    const next = await this.coverFor(name);
    if (next.source === 'NEON') return false;
    return this.attach(clubId, gameId, iconUrl, next);
  }

  /**
   * Manbasi yozilmagan eski rasm: neon muqova nomdan bir xil yasaladi, Steam/AI natijasi nom
   * bo'yicha keshda turadi — mos kelsa avtomatik; aks holda admin yuklagan deb hisoblanadi.
   */
  private async classifyLegacy(name: string, data: Buffer): Promise<CoverSource | 'UPLOAD'> {
    if (data.equals(await neonCover(name))) return 'NEON';
    const cached = await this.redis.getBuffer(legacyCacheKey(name)).catch(() => null);
    if (cached && cached.equals(data)) return 'STEAM';
    return 'UPLOAD';
  }

  private async markSource(gameId: string, iconUrl: string, source: string): Promise<void> {
    await this.prisma.game.updateMany({
      where: { id: gameId, iconUrl, iconSource: null },
      data: { iconSource: source },
    });
  }

  /** Nom bo'yicha eng yaxshi muqova (kesh → Steam (yuqori sifat) → SteamGridDB → Steam → Wikipedia → AI → neon) */
  async coverFor(name: string): Promise<{ data: Buffer; source: CoverSource }> {
    const online = this.config.get('GAME_ICON_ONLINE', { infer: true }) === 'true';
    if (!online) return { data: await neonCover(name), source: 'NEON' };
    const key = coverCacheKey(name);
    const [cached, cachedSource] = await Promise.all([
      this.redis.getBuffer(key).catch(() => null),
      this.redis.get(key + ':src').catch(() => null),
    ]);
    if (cached && cached.length > 0 && isCoverSource(cachedSource)) {
      return { data: cached, source: cachedSource };
    }
    const found = await this.findOnline(name);
    if (found) {
      await this.redis
        .multi()
        .set(key, found.data, 'EX', COVER_CACHE_TTL_SEC)
        .set(key + ':src', found.source, 'EX', COVER_CACHE_TTL_SEC)
        .exec()
        .catch(() => undefined);
      return found;
    }
    return { data: await neonCover(name), source: 'NEON' };
  }

  private async findOnline(name: string): Promise<{ data: Buffer; source: CoverSource } | null> {
    const warn = (what: string) => (err: unknown) => {
      this.logger.warn(`${what} (${name}): ${(err as Error).message}`);
      return null;
    };
    const appId = await this.steamAppId(name).catch(warn('Steam qidiruvi'));
    const steamHi = appId
      ? await this.download(steamAsset(appId, 'library_600x900_2x.jpg')).catch(warn('Steam rasmi'))
      : null;
    if (steamHi) return { data: steamHi, source: 'STEAM' };
    const grid = await this.fromSteamGridDb(name, appId).catch(warn('SteamGridDB'));
    if (grid) return { data: grid, source: 'STEAMGRIDDB' };
    const steam = appId ? await this.fromSteamFallback(appId).catch(warn('Steam rasmi')) : null;
    if (steam) return { data: steam, source: 'STEAM' };
    const wiki = await this.fromWikipedia(name).catch(warn('Wikipedia'));
    if (wiki) return { data: wiki, source: 'WIKIPEDIA' };
    const ai = await this.fromOpenAi(name).catch(warn('AI rasm'));
    if (ai) return { data: ai, source: 'AI' };
    return null;
  }

  /**
   * Rasmni o'yinga biriktiradi. `expected` — joriy iconUrl (null — rasmsiz): oraliqda admin
   * boshqa rasm qo'ygan bo'lsa tegmaydi; almashtirilgan eski avtomatik rasm o'chiriladi.
   */
  private async attach(
    clubId: string,
    gameId: string,
    expected: string | null,
    cover: { data: Buffer; source: CoverSource },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'GAME_ICON',
          mime: sniffImage(cover.data) ?? 'image/jpeg',
          size: cover.data.length,
          data: new Uint8Array(cover.data),
        },
        select: { id: true },
      });
      const res = await tx.game.updateMany({
        where: { id: gameId, clubId, iconUrl: expected },
        data: { iconUrl: ASSET_BACKGROUND_PREFIX + asset.id, iconSource: cover.source },
      });
      if (res.count === 0) {
        await tx.clubAsset.delete({ where: { id: asset.id } });
        return false;
      }
      if (expected?.startsWith(ASSET_BACKGROUND_PREFIX)) {
        await tx.clubAsset.deleteMany({
          where: { clubId, id: expected.slice(ASSET_BACKGROUND_PREFIX.length) },
        });
      }
      return true;
    });
  }

  // ---------------- Steam ----------------

  /** Steam do'konidan o'yin ID'si (aniq mos kelgan nom ustun) */
  private async steamAppId(name: string): Promise<string | null> {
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
    return hit ? String(hit.id) : null;
  }

  /** 600×900 tik muqova yoki (yangi o'yinlarda nomi xeshli) gorizontal sarlavha rasmi */
  private async fromSteamFallback(id: string): Promise<Buffer | null> {
    for (const c of [
      steamAsset(id, 'library_600x900.jpg'),
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`,
    ]) {
      const img = await this.download(c);
      if (img) return img;
    }
    const det = await fetch(
      `https://store.steampowered.com/api/appdetails?filters=basic&appids=${id}`,
      { signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) },
    );
    if (!det.ok) return null;
    const json = (await det.json()) as Record<string, { data?: { header_image?: string } }>;
    const header = json[id]?.data?.header_image;
    return header ? this.download(header) : null;
  }

  // ---------------- SteamGridDB ----------------

  /** SteamGridDB tik muqovasi: Steam ID bo'lsa u bo'yicha, aks holda nom bo'yicha qidiruv */
  private async fromSteamGridDb(name: string, steamId: string | null): Promise<Buffer | null> {
    const key = this.config.get('STEAMGRIDDB_API_KEY', { infer: true });
    if (!key) return null;
    const get = async <T>(path: string): Promise<T | null> => {
      const res = await fetch(SGDB_API + path, {
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(STEAM_TIMEOUT_MS),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return ((await res.json()) as { data?: T }).data ?? null;
    };
    const query = `?dimensions=${SGDB_DIMENSIONS}&types=static&nsfw=false&humor=false`;
    let grids = steamId ? await get<SgdbGrid[]>(`/grids/steam/${steamId}${query}`) : null;
    if (!grids?.length) {
      const term = cleanGameTitle(name) || name;
      const found = await get<{ id: number; name: string }[]>(
        '/search/autocomplete/' + encodeURIComponent(term),
      );
      const game =
        found?.find((g) => normTitle(g.name) === normTitle(term)) ??
        found?.find((g) => steamNameMatches(term, g.name));
      if (!game) return null;
      grids = await get<SgdbGrid[]>(`/grids/game/${game.id}${query}`);
    }
    const best = pickGrid(grids ?? []);
    return best ? this.download(best.url) : null;
  }

  // ---------------- Wikipedia ----------------

  private wikiNext = 0;

  /** Wikipedia API (kalitsiz); so'rovlar ketma-ket, WIKI_GAP_MS oraliq bilan */
  private async wiki<T>(params: Record<string, string>, retry = true): Promise<T> {
    const wait = this.wikiNext - Date.now();
    this.wikiNext = Math.max(Date.now(), this.wikiNext) + WIKI_GAP_MS;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const qs = new URLSearchParams({ action: 'query', format: 'json', ...params });
    const res = await fetchRetry(WIKI_API + '?' + qs.toString(), {
      headers: { 'User-Agent': 'ClubPass/1.0 (game cover lookup)' },
    });
    // Tez so'rovlar cheklovi — bir marta kutib qayta urinadi (Retry-After, ≤ 30 s)
    if (res.status === 429 && retry) {
      const sec = Math.min(30, Math.max(5, Number(res.headers.get('retry-after')) || 10));
      this.wikiNext = Math.max(this.wikiNext, Date.now() + sec * 1000);
      return this.wiki<T>(params, false);
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return (await res.json()) as T;
  }

  /**
   * Eski/Steam'da yo'q o'yinlar uchun: ingliz Wikipedia'dagi maqolaning quti muqovasi (infobox,
   * odatda ~256×360). Faqat o'yin haqidagi va nomi mos maqola; tor yoki gorizontal rasm (logo) olinmaydi.
   */
  private async fromWikipedia(name: string): Promise<Buffer | null> {
    const term = cleanGameTitle(name) || name;
    type Page = { title: string; index?: number; pageprops?: Record<string, string> };
    type PagesReply = { query?: { pages?: Record<string, Page> } };
    const props = { prop: 'pageprops', ppprop: 'page_image|page_image_free|wikibase-shortdesc' };
    const games = (r: PagesReply) =>
      Object.values(r.query?.pages ?? {})
        .filter((p) => isGameArticle(p.pageprops?.['wikibase-shortdesc'] ?? ''))
        .filter((p) => wikiTitleMatches(term, p.title))
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    // 1) Aniq maqola ("Will Rock", "WALL-E (video game)"), 2) topilmasa — qidiruv
    let pages = games(
      await this.wiki<PagesReply>({
        titles: `${term}|${term} (video game)`,
        redirects: '1',
        ...props,
      }),
    );
    if (!pages.some(wikiImage)) {
      const found = games(
        await this.wiki<PagesReply>({
          generator: 'search',
          gsrsearch: term,
          gsrlimit: '10',
          ...props,
        }),
      );
      // Aniq nom ustun (qidiruv birinchi bo'lib mashhurroq qismni berishi mumkin)
      const exact = (p: Page) => normTitle(stripWikiQualifier(p.title)) === normTitle(term);
      pages = [...found.filter(exact), ...found.filter((p) => !exact(p))];
    }
    const files = [...new Set(pages.map(wikiImage).filter((f): f is string => !!f))].slice(0, 4);
    if (!files.length) return null;
    type Info = { url: string; width: number; height: number };
    type InfoReply = {
      query?: {
        normalized?: { from: string; to: string }[];
        pages?: Record<string, { title: string; imageinfo?: Info[] }>;
      };
    };
    const info = await this.wiki<InfoReply>({
      titles: files.map((f) => 'File:' + f).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size',
    });
    const byTitle = new Map(
      Object.values(info.query?.pages ?? {}).map((p) => [p.title, p.imageinfo?.[0]]),
    );
    const norm = new Map((info.query?.normalized ?? []).map((n) => [n.from, n.to]));
    // Maqolalar tartibida birinchi tik muqova (gorizontal logo — keyingisi)
    for (const f of files) {
      const img = byTitle.get(norm.get('File:' + f) ?? 'File:' + f);
      if (img && img.width >= WIKI_MIN_W && img.height > img.width) {
        const data = await this.download(img.url);
        if (data) return data;
      }
    }
    return null;
  }

  private async download(url: string): Promise<Buffer | null> {
    if (!/^https:\/\//.test(url)) return null;
    const res = await fetchRetry(url);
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

/**
 * Tashqi so'rov: tarmoq xatosi yoki taymautda (server tarmog'i ba'zan uziladi — `fetch failed`,
 * ETIMEDOUT) 2 s kutib bir marta qayta urinadi. HTTP javob (404, 429) qayta urinishsiz qaytadi.
 */
async function fetchRetry(url: string, init: RequestInit = {}): Promise<Response> {
  const once = () => fetch(url, { ...init, signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) });
  try {
    return await once();
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
    return once();
  }
}

function steamAsset(id: string, file: string): string {
  return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/${file}`;
}

function coverCacheKey(name: string): string {
  return 'gamecover:v2:' + createHash('sha256').update(normTitle(name)).digest('hex');
}

/** Oldingi versiya keshi (faqat eski rasmlarni tanish uchun) */
function legacyCacheKey(name: string): string {
  return 'gamecover:' + createHash('sha256').update(normTitle(name)).digest('hex');
}

function isCoverSource(v: string | null): v is CoverSource {
  return v === 'STEAM' || v === 'STEAMGRIDDB' || v === 'WIKIPEDIA' || v === 'AI' || v === 'NEON';
}

/** Rasm o'lchami (o'qilmasa null) */
async function coverDims(data: Buffer): Promise<CoverDims | null> {
  try {
    const img = await Jimp.read(data);
    return { w: img.bitmap.width, h: img.bitmap.height };
  } catch {
    return null;
  }
}
