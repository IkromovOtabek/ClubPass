import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { suggestGameGroup, type ScannedGame } from '@clubpass/shared';
import type { Env } from '../config/env';
import { CatalogService } from '../catalog/catalog.service';
import { GameIconService } from '../catalog/game-icon.service';
import { REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { GameScanService } from './game-scan.service';

/** Bir kompyuter shuncha vaqtda bir marta avtomatik skanerlanadi (agent har ulanishda agent.info yuboradi) */
export const AUTO_SCAN_EVERY_SEC = 12 * 3600;
/** Ulanishdan keyin kutish — agent sessiya/katalogni tiklab olsin */
const AUTO_SCAN_DELAY_MS = 20_000;
/** Barcha disklarni aylanish uzoqroq davom etadi */
const AUTO_SCAN_TIMEOUT_MS = 180_000;

/**
 * Ishonchli manbadan topilgan o'yin darhol mijoz ekraniga chiqadi (Steam/Epic/Riot kutubxonasi,
 * o'yin papkasi). Yorliq (Start menyu, ish stoli) va internet dasturlari — yashirin: ular orasida
 * o'yin bo'lmagan dasturlar ko'p, admin kerakligini o'zi yoqadi.
 */
const VISIBLE_SOURCES = new Set(['steam', 'epic', 'riot', 'papka']);

export function autoVisible(source: string | null | undefined): boolean {
  return VISIBLE_SOURCES.has((source ?? '').toLowerCase());
}

/** Skaner natijasidan katalogga qo'shiladiganlar: yo'li ham, nomi ham katalogda yo'q (bir xil nom — bitta) */
export function newGamesFrom(
  scanned: ScannedGame[],
  existing: { name: string; exePath: string }[],
): ScannedGame[] {
  const names = new Set(existing.map((g) => g.name.trim().toLowerCase()));
  const paths = new Set(existing.map((g) => g.exePath.trim().toLowerCase()));
  const out: ScannedGame[] = [];
  for (const g of scanned) {
    const name = g.name.trim();
    const n = name.toLowerCase();
    const p = g.exePath.trim().toLowerCase();
    if (!name || names.has(n) || paths.has(p)) continue;
    names.add(n);
    paths.add(p);
    out.push({ ...g, name });
  }
  return out;
}

/**
 * Agent ulanganda kompyuterdagi o'yin va dasturlarni o'zi topib katalogga qo'shadi: o'yinlar
 * darhol mijoz ekraniga chiqadi, boshqa dasturlar yashirin (`autoVisible`); admin «Mijoz ekranida»
 * tugmasi bilan ko'rsatadi/yashiradi.
 * Yangi qo'shilganlarga muqova (Steam → AI → neon) fonda qo'yiladi.
 */
@Injectable()
export class GameAutoImportService {
  private readonly logger = new Logger(GameAutoImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gameScan: GameScanService,
    private readonly catalog: CatalogService,
    private readonly icons: GameIconService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** agent.info kelganda: kerak bo'lsa skanerni kechiktirib ishga tushiradi (javobni kutmaydi) */
  async onAgentInfo(pcId: string, clubId: string): Promise<void> {
    if (this.config.get('GAME_AUTO_IMPORT', { infer: true }) !== 'true') return;
    const ok = await this.redis.set('games:autoscan:' + pcId, '1', 'EX', AUTO_SCAN_EVERY_SEC, 'NX');
    if (ok !== 'OK') return;
    const timer = setTimeout(() => {
      this.importFrom(pcId, clubId).catch((err: unknown) => {
        this.logger.warn(`Avto-skaner (PC ${pcId}): ${(err as Error).message}`);
        // Muvaffaqiyatsiz — keyingi ulanishda qayta urinadi
        void this.redis.del('games:autoscan:' + pcId).catch(() => undefined);
      });
    }, AUTO_SCAN_DELAY_MS);
    timer.unref();
  }

  /** Skanerlab yangi o'yinlarni nofaol qilib qo'shadi; nechta qo'shilganini qaytaradi */
  async importFrom(pcId: string, clubId: string, timeoutMs = AUTO_SCAN_TIMEOUT_MS): Promise<number> {
    const scanned = await this.gameScan.scan(pcId, timeoutMs);
    const existing = await this.prisma.game.findMany({
      where: { clubId },
      select: { name: true, exePath: true, sortOrder: true },
    });
    const fresh = newGamesFrom(scanned, existing);
    if (fresh.length === 0) return 0;
    let order = existing.reduce((m, g) => Math.max(m, g.sortOrder), 0);
    const res = await this.prisma.game.createMany({
      data: fresh.map((g) => ({
        clubId,
        name: g.name.slice(0, 120),
        exePath: g.exePath,
        args: g.args?.trim() || null,
        groupName: suggestGameGroup(g.exePath),
        sortOrder: ++order,
        isActive: autoVisible(g.source),
      })),
      skipDuplicates: true,
    });
    this.logger.log(`Avto-skaner: ${res.count} ta yangi o'yin/dastur qo'shildi`);
    if (res.count > 0) {
      this.catalog.changed(clubId);
      this.icons.fillMissingInBackground(clubId);
    }
    return res.count;
  }
}
