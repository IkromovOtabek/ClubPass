import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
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
import { ShiftsService } from '../cash/shifts.service';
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
 * Naqd bir martalik kirish kodi: kassir yaratadi, mijoz kompyuter qulf
 * ekranida kiritadi. Kod faqat hash ko'rinishida saqlanadi; 30 daqiqa amal qiladi; bir PC'dan
 * 5 marta noto'g'ri kiritilsa — 10 daqiqa blok.
 */
@Injectable()
export class AccessCodesService {
  private readonly logger = new Logger(AccessCodesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly clock: ClockService,
    private readonly shifts: ShiftsService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async create(clubId: string, staffUserId: string, input: CreateAccessCodeInput) {
    return this.prisma.$transaction(async (tx) => {
      const shift = await this.shifts.lockOpen(tx, clubId);
      const now = this.clock.now();
      if (input.packageId) {
        const pkg = await tx.package.findFirst({
          where: { id: input.packageId, zone: { clubId }, isActive: true },
        });
        if (!pkg) throw new NotFoundException('Paket topilmadi');
      }
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
        const codeHash = hashCode(clubId, code);
        const clash = await tx.accessCode.count({
          where: { clubId, codeHash, usedAt: null, cancelledAt: null, expiresAt: { gt: now } },
        });
        if (clash) continue;
        const row = await tx.accessCode.create({
          data: {
            clubId,
            codeHash,
            kind: AccessCodeKind.CASH,
            prepaidMinutes: input.prepaidMinutes ?? null,
            prepaidAmount: input.prepaidAmount ?? null,
            packageId: input.packageId ?? null,
            shiftId: shift.id,
            createdById: staffUserId,
            expiresAt: new Date(now.getTime() + ACCESS_CODE_TTL_MIN * MIN_MS),
          },
        });
        return { id: row.id, code, kind: row.kind, expiresAt: row.expiresAt };
      }
      throw new ConflictException('Kod yaratib bo‘lmadi, qayta urinib ko‘ring');
    });
  }

  /** Faol (ishlatilmagan, muddati o'tmagan) kodlar — kodning o'zisiz */
  active(clubId: string) {
    return this.prisma.accessCode.findMany({
      where: {
        clubId,
        kind: AccessCodeKind.CASH,
        usedAt: null,
        cancelledAt: null,
        expiresAt: { gt: this.clock.now() },
      },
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
   * Kod faqat sessiya ochilgan tranzaksiya ichida ishlatilgan deb belgilanadi.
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
        kind: AccessCodeKind.CASH,
        codeHash: hashCode(pc.clubId, code),
        usedAt: null,
        cancelledAt: null,
        expiresAt: { gt: now },
      },
    });
    if (!row?.shiftId) {
      const n = await this.redis.incr(failKey(pcId));
      if (n === 1) await this.redis.expire(failKey(pcId), ACCESS_CODE_LOCK_MIN * 60);
      throw new NotFoundException("Kod noto'g'ri yoki muddati o'tgan");
    }
    const session = await this.sessions.startCash(
      pcId,
      row.createdById,
      row.shiftId,
      {
        prepaidMinutes: row.prepaidMinutes ?? undefined,
        prepaidAmount: row.prepaidAmount ?? undefined,
        packageId: row.packageId ?? undefined,
      },
      async (tx, created) => {
        const usedAt = this.clock.now();
        const claimed = await tx.accessCode.updateMany({
          where: { id: row.id, usedAt: null, cancelledAt: null, expiresAt: { gt: usedAt } },
          data: { usedAt, pcId, sessionId: created.id },
        });
        if (claimed.count !== 1) throw new NotFoundException("Kod noto'g'ri yoki muddati o'tgan");
      },
    );
    await this.redis
      .del(failKey(pcId))
      .catch(() => this.logger.warn('Kirish kodi hisoblagichi tozalanmadi'));
    return { sessionId: session.id };
  }
}
