import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { PcStatus } from '@prisma/client';
import { ServerToAgentEvent, type PcWakePayload } from '@clubpass/shared';
import type Redis from 'ioredis';
import { REDIS } from '../infra/infra.module';
import { SmartPlugService } from '../power/smart-plug.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SessionsService } from './sessions.service';

/** O'chiq PC yoqilib, agent ulanguncha naqd sessiya shuncha kutadi */
export const PENDING_START_TTL_SEC = 300;
/** Uyg'otish signalini yuboradigan yoniq PC'lar soni */
export const MAX_WAKE_RELAYS = 3;

interface PendingCashStart {
  staffUserId: string;
  shiftId: string;
  prepaidMinutes?: number;
  /** tiyin, satr */
  prepaidAmount?: string;
  packageId?: string;
  bookingId?: string;
}

const pendingKey = (pcId: string) => 'pc:pending-cash:' + pcId;

type WakePlan =
  | { method: 'wol'; relayPcIds: string[]; payload: PcWakePayload }
  | { method: 'plug'; pcId: string };

export interface WakeResult {
  /** wol — Wake-on-LAN relay orqali; plug — aqlli rozetka o'chirib-yoqildi */
  method: 'wol' | 'plug';
  relayPcIds: string[];
}

/**
 * Kompyuterni yoqish (Wake-on-LAN) va "yoqib ochish".
 * Server bulutda — magic packet'ni faqat shu tarmoqdagi kompyuter yubora oladi, shuning uchun
 * buyruq klubdagi boshqa onlayn agentga (relay) beriladi.
 */
@Injectable()
export class PcPowerService {
  private readonly logger = new Logger(PcPowerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly sessions: SessionsService,
    private readonly plugs: SmartPlugService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /**
   * O'chiq PC'ni uyg'otadi. Signal shu klubdagi 3 tagacha yoniq PC orqali yuboriladi
   * (magic packet takrorlansa zarari yo'q, bittasi uzatmasa ham ishonchliroq).
   */
  async wake(pcId: string): Promise<WakeResult> {
    return this.sendWake(await this.prepareWake(pcId));
  }

  /**
   * Yoqish usuli: MAC ma'lum va klubda yoniq PC bor — Wake-on-LAN (relay orqali);
   * aks holda PC'ga aqlli rozetka bog'langan bo'lsa — rozetkani o'chirib-yoqish.
   */
  private async prepareWake(pcId: string): Promise<WakePlan> {
    const pc = await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId } });
    if (this.realtime.isAgentOnline(pcId))
      throw new ConflictException('Kompyuter allaqachon yoniq');
    const online = new Set(this.realtime.onlinePcIds());
    const relays = pc.macAddress
      ? await this.prisma.pc.findMany({
          where: { clubId: pc.clubId, id: { in: [...online].filter((id) => id !== pcId) } },
          orderBy: { lastSeenAt: 'desc' },
          take: MAX_WAKE_RELAYS,
          select: { id: true },
        })
      : [];
    if (pc.macAddress && relays.length > 0) {
      const payload: PcWakePayload = { targetPcId: pcId, mac: pc.macAddress };
      return { method: 'wol', relayPcIds: relays.map((r) => r.id), payload };
    }
    if (await this.plugs.canCycle(pcId)) return { method: 'plug', pcId };
    if (!pc.macAddress) {
      throw new ConflictException(
        "Kompyuterning MAC manzili noma'lum va aqlli rozetka bog'lanmagan — Sozlamalar",
      );
    }
    throw new ConflictException(
      "Klubda yoniq kompyuter yo'q — uyg'otish signali shu tarmoqdagi boshqa kompyuter orqali yuboriladi. Yoniq kompyuterisiz yoqish uchun aqlli rozetka ulang (Sozlamalar)",
    );
  }

  private async sendWake(plan: WakePlan): Promise<WakeResult> {
    if (plan.method === 'plug') {
      await this.plugs.powerCycle(plan.pcId);
      return { method: 'plug', relayPcIds: [] };
    }
    for (const id of plan.relayPcIds) {
      this.realtime.toAgent(id, ServerToAgentEvent.PcWake, plan.payload);
    }
    return { method: 'wol', relayPcIds: plan.relayPcIds };
  }

  /** O'chiq PC'ga naqd sessiya: yoqiladi, agent ulanganda sessiya avtomatik ochiladi. */
  async wakeAndStartCash(
    pcId: string,
    start: {
      staffUserId: string;
      shiftId: string;
      prepaidMinutes?: number;
      prepaidAmount?: bigint;
      packageId?: string;
      bookingId?: string;
    },
  ) {
    const wake = await this.prepareWake(pcId);
    const pending: PendingCashStart = {
      staffUserId: start.staffUserId,
      shiftId: start.shiftId,
      prepaidMinutes: start.prepaidMinutes,
      prepaidAmount: start.prepaidAmount?.toString(),
      packageId: start.packageId,
      bookingId: start.bookingId,
    };
    const saved = await this.redis.set(
      pendingKey(pcId),
      JSON.stringify(pending),
      'EX',
      PENDING_START_TTL_SEC,
      'NX',
    );
    if (!saved) throw new ConflictException('Kompyuterni yoqish jarayoni boshlangan');
    // Agent signalni yuborishdan oldin ham ulanib ulgurgan bo'lishi mumkin.
    if (this.realtime.isAgentOnline(pcId)) {
      const pc = await this.prisma.pc.findUniqueOrThrow({
        where: { id: pcId },
        select: { status: true },
      });
      await this.onAgentReady(pcId, pc.status);
    }
    let res: WakeResult;
    try {
      res = await this.sendWake(wake);
    } catch (err) {
      await this.redis.del(pendingKey(pcId));
      throw err;
    }
    return {
      pending: true as const,
      method: res.method,
      relayPcIds: res.relayPcIds,
      expiresInSec: PENDING_START_TTL_SEC,
    };
  }

  /** Agent ulandi: kutilayotgan naqd sessiya bo'lsa — ochiladi (bir marta). */
  async onAgentReady(pcId: string, status: PcStatus): Promise<void> {
    if (status !== PcStatus.IDLE) return;
    try {
      const raw = await this.redis.getdel(pendingKey(pcId));
      if (!raw) return;
      const p = JSON.parse(raw) as PendingCashStart;
      await this.sessions.startCash(pcId, p.staffUserId, p.shiftId, {
        prepaidMinutes: p.prepaidMinutes,
        prepaidAmount: p.prepaidAmount !== undefined ? BigInt(p.prepaidAmount) : undefined,
        packageId: p.packageId,
        bookingId: p.bookingId,
      });
    } catch (err) {
      this.logger.warn('Yoqib ochish bajarilmadi: ' + (err as Error).message);
    }
  }
}
