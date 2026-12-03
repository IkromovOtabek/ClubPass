import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccessCodeKind } from '@prisma/client';
import {
  ACCESS_CODE_LOCK_MIN,
  ACCESS_CODE_MAX_FAILS,
  ACCESS_CODE_TTL_MIN,
  type CreateAccessCodeInput,
} from '@clubpass/shared';
import { createHash, randomInt } from 'node:crypto';
import type Redis from 'ioredis';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from './sessions.service';

const MIN_MS = 60_000;
const failKey = (pcId: string) => 'codelogin:fail:' + pcId;

function hashCode(clubId: string, code: string): string {
  return createHash('sha256')
    .update(clubId + ':' + code)
    .digest('hex');
}

/**
 * Bir martalik kirish kodi: kassir yaratadi (naqd yoki mijoz hamyonidan), mijoz kompyuter qulf
 * ekranida kiritadi. Kod faqat hash ko'rinishida saqlanadi; 30 daqiqa amal qiladi; bir PC'dan
 * 5 marta noto'g'ri kiritilsa — 10 daqiqa blok.
 */
@Injectable()
export class AccessCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async create(clubId: string, staffUserId: string, input: CreateAccessCodeInput) {
    const now = this.clock.now();
    let shiftId: string | null = null;
    if (input.userId) {
      const wallet = await this.prisma.wallet.findUnique({ where: { userId: input.userId } });
      if (!wallet) throw new NotFoundException('Mijoz topilmadi');
    } else {
      // Naqd: pul hozir olinadi — ochiq smena shart
      const shift = await this.prisma.cashShift.findFirst({
        where: { clubId, closedAt: null },
        select: { id: true },
      });
      if (!shift) throw new ConflictException('Kassa smenasi ochilmagan — avval smenani oching');
      shiftId = shift.id;
      if (input.packageId) {
        const pkg = await this.prisma.package.findFirst({
          where: { id: input.packageId, zone: { clubId }, isActive: true },
        });
        if (!pkg) throw new NotFoundException('Paket topilmadi');
      }
    }
    // Klubdagi faol kodlar orasida takrorlanmasin
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const codeHash = hashCode(clubId, code);
      const clash = await this.prisma.accessCode.count({
        where: { clubId, codeHash, usedAt: null, cancelledAt: null, expiresAt: { gt: now } },
      });
      if (clash) continue;
      const row = await this.prisma.accessCode.create({
        data: {
          clubId,
          codeHash,
          kind: input.userId ? AccessCodeKind.WALLET : AccessCodeKind.CASH,
          userId: input.userId ?? null,
          prepaidMinutes: input.prepaidMinutes ?? null,
          prepaidAmount: input.prepaidAmount ?? null,
          packageId: input.packageId ?? null,
          shiftId,
          createdById: staffUserId,
          expiresAt: new Date(now.getTime() + ACCESS_CODE_TTL_MIN * MIN_MS),
        },
      });
      // Kodning o'zi faqat shu javobda ko'rinadi
      return { id: row.id, code, kind: row.kind, expiresAt: row.expiresAt };
    }
    throw new ConflictException('Kod yaratib bo‘lmadi, qayta urinib ko‘ring');
  }

  /** Faol (ishlatilmagan, muddati o'tmagan) kodlar — kodning o'zisiz */
  active(clubId: string) {
    return this.prisma.accessCode.findMany({
      where: { clubId, usedAt: null, cancelledAt: null, expiresAt: { gt: this.clock.now() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        kind: true,
        userId: true,
        prepaidMinutes: true,
        prepaidAmount: true,
        packageId: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  }

  async cancel(clubId: string, id: string): Promise<void> {
    const r = await this.prisma.accessCode.updateMany({
      where: { id, clubId, usedAt: null, cancelledAt: null },
      data: { cancelledAt: this.clock.now() },
    });
    if (r.count !== 1) throw new NotFoundException('Faol kod topilmadi');
  }

  /**
   * Agent qulf ekrani: kodni tekshiradi va sessiyani ochadi. Kod avval atomik band qilinadi,
   * sessiya ochilmasa — qaytariladi (qayta urinish mumkin).
   */
  async login(pcId: string, code: string) {
    const fails = Number((await this.redis.get(failKey(pcId))) ?? 0);
    if (fails >= ACCESS_CODE_MAX_FAILS) {
      throw new HttpException(
        "Juda ko'p noto'g'ri urinish — " + ACCESS_CODE_LOCK_MIN + ' daqiqadan keyin',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const pc = await this.prisma.pc.findUniqueOrThrow({
      where: { id: pcId },
      select: { clubId: true },
    });
    const now = this.clock.now();
    const row = await this.prisma.accessCode.findFirst({
      where: {
        clubId: pc.clubId,
        codeHash: hashCode(pc.clubId, code),
        usedAt: null,
        cancelledAt: null,
        expiresAt: { gt: now },
      },
    });
    if (!row) {
      const n = await this.redis.incr(failKey(pcId));
      if (n === 1) await this.redis.expire(failKey(pcId), ACCESS_CODE_LOCK_MIN * 60);
      throw new NotFoundException("Kod noto'g'ri yoki muddati o'tgan");
    }
    const claimed = await this.prisma.accessCode.updateMany({
      where: { id: row.id, usedAt: null, cancelledAt: null },
      data: { usedAt: now, pcId },
    });
    if (claimed.count !== 1) throw new NotFoundException("Kod noto'g'ri yoki muddati o'tgan");
    try {
      const session =
        row.kind === AccessCodeKind.WALLET
          ? await this.sessions.startWallet(row.userId!, pcId)
          : await this.sessions.startCash(pcId, row.createdById, row.shiftId!, {
              prepaidMinutes: row.prepaidMinutes ?? undefined,
              prepaidAmount: row.prepaidAmount ?? undefined,
              packageId: row.packageId ?? undefined,
            });
      await this.prisma.accessCode.update({
        where: { id: row.id },
        data: { sessionId: session.id },
      });
      await this.redis.del(failKey(pcId));
      return { sessionId: session.id };
    } catch (err) {
      await this.prisma.accessCode.update({
        where: { id: row.id },
        data: { usedAt: null, pcId: null },
      });
      throw err;
    }
  }
}
