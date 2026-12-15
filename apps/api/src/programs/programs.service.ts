import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SessionStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { normalizeExeName, ServerToAgentEvent } from '@clubpass/shared';
import { parseAgentPin } from '../clubs/agent-pin';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** Ishlayotgan dasturlar ro'yxati shuncha vaqt saqlanadi (agent har daqiqada yangilaydi) */
const LIVE_TTL_SEC = 180;
/** Bir PC'dan hisobotlar orasidagi minimal interval (ko'p yuborilsa daqiqalar ko'paymasin) */
const REPORT_MIN_INTERVAL_SEC = 50;

const liveKey = (pcId: string) => 'pc:apps:' + pcId;
const throttleKey = (pcId: string) => 'pc:apps:tick:' + pcId;

/** Klub vaqt mintaqasidagi sana (YYYY-MM-DD) → `@db.Date` uchun UTC yarim tun */
function clubDay(now: Date, timeZone: string): Date {
  return new Date(new Intl.DateTimeFormat('en-CA', { timeZone }).format(now) + 'T00:00:00Z');
}

/**
 * Dasturlar: taqiqlanganlar ro'yxati (agentga `agent.config.blockedApps`), agentning har daqiqalik
 * hisobotidan statistika (faqat faol, pauzadagi bo'lmagan sessiya vaqtida) va jonli ro'yxat.
 */
@Injectable()
export class ProgramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async blockedNames(clubId: string): Promise<string[]> {
    const rows = await this.prisma.blockedApp.findMany({
      where: { clubId },
      select: { exe: true },
      orderBy: { exe: 'asc' },
    });
    return rows.map((r) => r.exe);
  }

  listBlocked(clubId: string) {
    return this.prisma.blockedApp.findMany({ where: { clubId }, orderBy: { exe: 'asc' } });
  }

  async addBlocked(clubId: string, exe: string, note?: string) {
    const name = normalizeExeName(exe);
    const row = await this.prisma.blockedApp.upsert({
      where: { clubId_exe: { clubId, exe: name } },
      create: { clubId, exe: name, note: note || null },
      update: { note: note || null },
    });
    await this.pushConfig(clubId);
    return row;
  }

  async removeBlocked(clubId: string, id: string) {
    const deleted = await this.prisma.blockedApp.deleteMany({ where: { id, clubId } });
    if (deleted.count === 0) throw new NotFoundException('Dastur topilmadi');
    await this.pushConfig(clubId);
  }

  /** Ulangan agentlarga yangi ro'yxat (boshqa sozlamalar o'zgarmaydi — agent faqat shu maydonni oladi). */
  private async pushConfig(clubId: string) {
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { agentPinHash: true, pcBackground: true, pcTheme: true, pcThemeOptions: true },
    });
    this.realtime.toClubAgents(clubId, ServerToAgentEvent.Config, {
      adminPin: parseAgentPin(club.agentPinHash),
      background: club.pcBackground,
      theme: club.pcTheme,
      themeOptions: club.pcThemeOptions,
      blockedApps: await this.blockedNames(clubId),
    });
  }

  /**
   * Agent hisoboti: jonli ro'yxat yangilanadi; faol (pauzada emas) sessiya bo'lsa har dastur
   * uchun kunlik hisobga 1 daqiqa qo'shiladi. 50 s'dan tez kelgan hisobot daqiqa qo'shmaydi.
   */
  async report(pcId: string, apps: string[]): Promise<void> {
    const names = [...new Set(apps.map(normalizeExeName).filter(Boolean))].slice(0, 50);
    const now = this.clock.now();
    await this.redis.set(
      liveKey(pcId),
      JSON.stringify({ apps: names, at: now.toISOString() }),
      'EX',
      LIVE_TTL_SEC,
    );
    if (names.length === 0) return;
    const first = await this.redis.set(throttleKey(pcId), '1', 'EX', REPORT_MIN_INTERVAL_SEC, 'NX');
    if (first !== 'OK') return;
    const session = await this.prisma.session.findFirst({
      where: { pcId, status: SessionStatus.ACTIVE, pausedAt: null },
      select: { clubId: true, club: { select: { timezone: true } } },
    });
    if (!session) return;
    const day = clubDay(now, session.club.timezone);
    // Bitta so'rov bilan: yangi qator yoki +1 daqiqa
    await this.prisma.$executeRaw`
      INSERT INTO "AppUsageDaily" ("clubId", "pcId", "day", "exe", "minutes")
      SELECT ${session.clubId}::uuid, ${pcId}::uuid, ${day}::date, unnest(${names}::text[]), 1
      ON CONFLICT ("pcId", "day", "exe") DO UPDATE SET "minutes" = "AppUsageDaily"."minutes" + 1`;
  }

  async live(pcId: string): Promise<{ apps: string[]; at: string | null; online: boolean }> {
    const online = this.realtime.isAgentOnline(pcId);
    const raw = await this.redis.get(liveKey(pcId));
    if (!raw) return { apps: [], at: null, online };
    return { ...(JSON.parse(raw) as { apps: string[]; at: string }), online };
  }

  killProcess(pcId: string, exe: string): { sent: boolean } {
    if (!this.realtime.isAgentOnline(pcId)) return { sent: false };
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcKillProcess, { exe: normalizeExeName(exe) });
    return { sent: true };
  }

  /** Eng ko'p o'ynalgan dasturlar (daqiqa, nechta PC'da), sana oralig'i — klub kunlari. */
  async top(clubId: string, from: string, to: string) {
    const rows = await this.prisma.$queryRaw<{ exe: string; minutes: bigint; pcs: bigint }[]>(
      Prisma.sql`
        SELECT "exe", SUM("minutes")::bigint AS "minutes", COUNT(DISTINCT "pcId")::bigint AS "pcs"
        FROM "AppUsageDaily"
        WHERE "clubId" = ${clubId}::uuid AND "day" BETWEEN ${from}::date AND ${to}::date
        GROUP BY "exe"
        ORDER BY 2 DESC
        LIMIT 30`,
    );
    return rows.map((r) => ({ exe: r.exe, minutes: Number(r.minutes), pcs: Number(r.pcs) }));
  }
}
