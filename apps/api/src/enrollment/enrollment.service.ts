import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EnrollmentStatus, PcStatus, Prisma, type PcEnrollment } from '@prisma/client';
import {
  AGENT_PAIRING_ALPHABET,
  AGENT_PAIRING_CODE_LENGTH,
  ENROLL_CLAIM_TTL_MIN,
  ENROLL_TOKEN_PREFIX,
  clubAccessState,
  hardwareOf,
  isClubUsable,
  type AgentEnrollInput,
  type AgentEnrollState,
  type AgentEnrollStatusInput,
  type ApproveEnrollmentInput,
  type DeviceInfo,
} from '@clubpass/shared';
import type Redis from 'ioredis';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { generateAgentKey, hashAgentKey } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';

/** Tasdiqlangan kalit agent so'raguncha shu muddat saqlanadi */
const APPROVED_KEY_TTL_SEC = 24 * 3600;
const keyKey = (enrollmentId: string) => 'enroll:key:' + enrollmentId;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Admin ro'yxatida ko'rsatiladigan maydonlar (sirlar chiqmaydi) */
export const enrollmentPublicSelect = {
  id: true,
  status: true,
  hostname: true,
  macAddress: true,
  localIp: true,
  publicIp: true,
  connectionType: true,
  linkSpeedMbps: true,
  agentVersion: true,
  hardware: true,
  pcId: true,
  tokenId: true,
  decidedAt: true,
  lastSeenAt: true,
  createdAt: true,
} as const satisfies Prisma.PcEnrollmentSelect;

function infoData(info: DeviceInfo) {
  return {
    hostname: info.hostname,
    macAddress: info.macAddress ?? null,
    localIp: info.localIp ?? null,
    connectionType: info.connectionType,
    linkSpeedMbps: info.linkSpeedMbps ?? null,
    agentVersion: info.agentVersion ?? null,
    hardware: hardwareOf(info) as Prisma.InputJsonValue,
  };
}

/**
 * Kompyuterni ulash: agent o'zini tanitadi (token bilan yoki ekrandagi kod bilan),
 * admin tasdiqlaydi — shunda PC yaratiladi va agent kalitini bir marta oladi.
 */
@Injectable()
export class EnrollmentService {
  private readonly logger = new Logger(EnrollmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  // --- Tokenlar ---
  async createToken(clubId: string, hours: number, createdById: string) {
    const token = ENROLL_TOKEN_PREFIX + randomBytes(24).toString('base64url');
    const expiresAt = new Date(this.clock.now().getTime() + hours * 3600_000);
    const row = await this.prisma.pcEnrollToken.create({
      data: {
        clubId,
        tokenHash: sha256(token),
        tokenPrefix: token.slice(0, 10),
        createdById,
        expiresAt,
      },
    });
    return { id: row.id, token, tokenPrefix: row.tokenPrefix, expiresAt: row.expiresAt };
  }

  listTokens(clubId: string) {
    return this.prisma.pcEnrollToken.findMany({
      where: { clubId, revokedAt: null, expiresAt: { gt: this.clock.now() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, tokenPrefix: true, expiresAt: true, usedCount: true, createdAt: true },
    });
  }

  async revokeToken(clubId: string, tokenId: string): Promise<void> {
    const res = await this.prisma.pcEnrollToken.updateMany({
      where: { id: tokenId, clubId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    if (res.count === 0) throw new NotFoundException('Token topilmadi');
  }

  // --- Agent ---
  async enroll(input: AgentEnrollInput, publicIp: string | null): Promise<AgentEnrollState> {
    const now = this.clock.now();
    const secretHash = sha256(input.deviceSecret);
    const token = input.enrollToken ? await this.resolveToken(input.enrollToken) : null;

    const existing = await this.prisma.pcEnrollment.findUnique({
      where: { deviceId: input.deviceId },
    });
    if (existing && existing.secretHash !== secretHash) {
      throw new ConflictException('Bu qurilma identifikatori band');
    }

    let row: PcEnrollment;
    if (!existing) {
      row = await this.prisma.pcEnrollment.create({
        data: {
          deviceId: input.deviceId,
          secretHash,
          publicIp,
          lastSeenAt: now,
          ...infoData(input.info),
          ...(token
            ? { status: EnrollmentStatus.PENDING, clubId: token.clubId, tokenId: token.id }
            : { status: EnrollmentStatus.UNCLAIMED, ...(await this.newClaim()) }),
        },
      });
    } else {
      // Token bilan qayta o'rnatish: kutilmagan yoki rad etilgan qurilma yana navbatga tushadi
      const requeue =
        token &&
        (existing.status === EnrollmentStatus.UNCLAIMED ||
          existing.status === EnrollmentStatus.REJECTED);
      row = await this.prisma.pcEnrollment.update({
        where: { id: existing.id },
        data: {
          publicIp,
          lastSeenAt: now,
          ...(existing.status !== EnrollmentStatus.APPROVED && infoData(input.info)),
          ...(requeue && {
            status: EnrollmentStatus.PENDING,
            clubId: token.clubId,
            tokenId: token.id,
            claimCode: null,
            claimExpiresAt: null,
            decidedAt: null,
            decidedById: null,
          }),
        },
      });
    }
    if (token && (!existing || row.tokenId !== existing.tokenId)) {
      await this.prisma.pcEnrollToken.update({
        where: { id: token.id },
        data: { usedCount: { increment: 1 } },
      });
    }
    if (row.clubId && (!existing || existing.status !== row.status || !existing.clubId)) {
      this.realtime.enrollmentChanged(row.clubId);
    }
    return this.state(row);
  }

  /** Agent har 5 s so'raydi. UNCLAIMED kod muddati o'tgan bo'lsa — yangisi beriladi. */
  async status(input: AgentEnrollStatusInput, publicIp: string | null): Promise<AgentEnrollState> {
    let row = await this.prisma.pcEnrollment.findUnique({ where: { deviceId: input.deviceId } });
    if (!row || row.secretHash !== sha256(input.deviceSecret)) {
      throw new NotFoundException("Ulanish so'rovi topilmadi");
    }
    const now = this.clock.now();
    const expired =
      row.status === EnrollmentStatus.UNCLAIMED &&
      (!row.claimExpiresAt || row.claimExpiresAt <= now);
    row = await this.prisma.pcEnrollment.update({
      where: { id: row.id },
      data: { lastSeenAt: now, publicIp, ...(expired && (await this.newClaim())) },
    });
    return this.state(row);
  }

  // --- Admin ---
  async list(clubId: string, adminIp: string | null) {
    const since = new Date(this.clock.now().getTime() - 24 * 3600_000);
    const [rows, pcs] = await Promise.all([
      this.prisma.pcEnrollment.findMany({
        where: {
          clubId,
          OR: [
            { status: EnrollmentStatus.PENDING },
            {
              status: { in: [EnrollmentStatus.APPROVED, EnrollmentStatus.REJECTED] },
              decidedAt: { gt: since },
            },
          ],
        },
        orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
        select: enrollmentPublicSelect,
      }),
      this.prisma.pc.findMany({
        where: { clubId, archivedAt: null, publicIp: { not: null } },
        select: { publicIp: true },
        distinct: ['publicIp'],
      }),
    ]);
    const clubIps = new Set(pcs.map((p) => p.publicIp!));
    return rows.map((r) => ({
      ...r,
      /** ADMIN — admin bilan bir tarmoqda; CLUB — klubning boshqa kompyuterlari bilan bir tarmoqda */
      network: !r.publicIp
        ? null
        : r.publicIp === adminIp
          ? ('ADMIN' as const)
          : clubIps.has(r.publicIp)
            ? ('CLUB' as const)
            : ('OTHER' as const),
    }));
  }

  /** Agent ekranidagi kod bilan qurilmani shu klubga bog'lash */
  async claim(clubId: string, code: string) {
    const row = await this.prisma.pcEnrollment.findUnique({ where: { claimCode: code } });
    if (
      !row ||
      row.status !== EnrollmentStatus.UNCLAIMED ||
      !row.claimExpiresAt ||
      row.claimExpiresAt <= this.clock.now()
    ) {
      throw new GoneException(
        "Kod noto'g'ri yoki muddati o'tgan — kompyuter ekranidagi yangi kodni kiriting",
      );
    }
    const updated = await this.prisma.pcEnrollment.update({
      where: { id: row.id },
      data: { clubId, status: EnrollmentStatus.PENDING, claimCode: null, claimExpiresAt: null },
      select: enrollmentPublicSelect,
    });
    this.realtime.enrollmentChanged(clubId);
    return updated;
  }

  async approve(
    clubId: string,
    enrollmentId: string,
    input: ApproveEnrollmentInput,
    staffUserId: string,
  ) {
    const res = await this.approveOne(clubId, enrollmentId, input, staffUserId);
    this.realtime.enrollmentChanged(clubId);
    return res;
  }

  async approveAll(clubId: string, zoneId: string, staffUserId: string) {
    const pending = await this.prisma.pcEnrollment.findMany({
      where: { clubId, status: EnrollmentStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    const approved: { enrollmentId: string; pcId: string; number: number }[] = [];
    for (const e of pending) {
      const r = await this.approveOne(clubId, e.id, { zoneId }, staffUserId);
      approved.push({ enrollmentId: e.id, ...r });
    }
    if (approved.length > 0) this.realtime.enrollmentChanged(clubId);
    return { approved };
  }

  async reject(clubId: string, enrollmentId: string, staffUserId: string) {
    const res = await this.prisma.pcEnrollment.updateMany({
      where: { id: enrollmentId, clubId, status: EnrollmentStatus.PENDING },
      data: {
        status: EnrollmentStatus.REJECTED,
        decidedById: staffUserId,
        decidedAt: this.clock.now(),
      },
    });
    if (res.count === 0) throw new NotFoundException("Kutilayotgan ulanish so'rovi topilmadi");
    this.realtime.enrollmentChanged(clubId);
  }

  // --- ichki ---
  private async approveOne(
    clubId: string,
    enrollmentId: string,
    input: ApproveEnrollmentInput,
    staffUserId: string,
  ): Promise<{ pcId: string; number: number }> {
    const e = await this.prisma.pcEnrollment.findFirst({ where: { id: enrollmentId, clubId } });
    if (!e) throw new NotFoundException("Ulanish so'rovi topilmadi");
    if (e.status !== EnrollmentStatus.PENDING) {
      throw new ConflictException("So'rov allaqachon ko'rib chiqilgan");
    }
    const zone = await this.prisma.zone.findFirst({ where: { id: input.zoneId, clubId } });
    if (!zone) throw new NotFoundException('Zona topilmadi');

    const agentKey = generateAgentKey();
    const pcData = {
      zoneId: zone.id,
      agentKeyHash: hashAgentKey(agentKey),
      hostname: e.hostname,
      localIp: e.localIp,
      publicIp: e.publicIp,
      connectionType: e.connectionType,
      linkSpeedMbps: e.linkSpeedMbps,
      agentVersion: e.agentVersion,
      hardware: e.hardware ?? Prisma.JsonNull,
      hardwareAt: this.clock.now(),
      ...(e.macAddress && { macAddress: e.macAddress }),
    };

    const pc = await this.prisma.$transaction(async (tx) => {
      let pc;
      if (input.pcId) {
        const target = await tx.pc.findFirst({
          where: { id: input.pcId, clubId, archivedAt: null },
        });
        if (!target) throw new NotFoundException('Kompyuter topilmadi');
        if (target.status === PcStatus.IN_USE) {
          throw new ConflictException(
            "Band kompyuterga bog'lab bo'lmaydi — sessiya tugashini kuting",
          );
        }
        pc = await tx.pc.update({ where: { id: target.id }, data: pcData });
      } else {
        let number = input.number;
        if (number === undefined) {
          const max = await tx.pc.aggregate({
            where: { clubId, archivedAt: null },
            _max: { number: true },
          });
          number = (max._max.number ?? 0) + 1;
        } else if (
          await tx.pc.findFirst({
            where: { clubId, number, archivedAt: null },
            select: { id: true },
          })
        ) {
          throw new ConflictException('PC #' + number + ' raqami band');
        }
        pc = await tx.pc.create({ data: { clubId, number, ...pcData } });
      }
      const res = await tx.pcEnrollment.updateMany({
        where: { id: e.id, status: EnrollmentStatus.PENDING },
        data: {
          status: EnrollmentStatus.APPROVED,
          pcId: pc.id,
          decidedById: staffUserId,
          decidedAt: this.clock.now(),
        },
      });
      if (res.count !== 1) throw new ConflictException("So'rov allaqachon ko'rib chiqilgan");
      return pc;
    });

    await this.redis.set(keyKey(e.id), agentKey, 'EX', APPROVED_KEY_TTL_SEC);
    // Mavjud PC'ga bog'langan bo'lsa — eski agent uziladi
    this.realtime.disconnectAgent(pc.id);
    this.logger.log('Kompyuter ulandi: PC #' + pc.number + ' (' + e.hostname + ')');
    return { pcId: pc.id, number: pc.number };
  }

  private async resolveToken(token: string) {
    const row = await this.prisma.pcEnrollToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { club: { select: { status: true, trialEndsAt: true, glavniyLinkedAt: true } } },
    });
    if (!row || row.revokedAt || row.expiresAt <= this.clock.now()) {
      throw new ForbiddenException("O'rnatish tokeni noto'g'ri yoki muddati o'tgan");
    }
    if (!isClubUsable(clubAccessState(row.club, this.clock.now()))) {
      throw new ForbiddenException('Klub bloklangan');
    }
    if (row.club.glavniyLinkedAt) {
      throw new ForbiddenException('Klub glavniydan boshqariladi: kompyuterni glavniyga ulang');
    }
    return row;
  }

  private async newClaim() {
    for (let i = 0; i < 5; i++) {
      let code = '';
      for (let j = 0; j < AGENT_PAIRING_CODE_LENGTH; j++) {
        code += AGENT_PAIRING_ALPHABET[randomInt(AGENT_PAIRING_ALPHABET.length)];
      }
      const taken = await this.prisma.pcEnrollment.findUnique({
        where: { claimCode: code },
        select: { id: true },
      });
      if (!taken) {
        return {
          claimCode: code,
          claimExpiresAt: new Date(this.clock.now().getTime() + ENROLL_CLAIM_TTL_MIN * 60_000),
        };
      }
    }
    throw new Error('Ulanish kodi yaratilmadi');
  }

  private async state(row: PcEnrollment): Promise<AgentEnrollState> {
    const [club, pc, agentKey] = await Promise.all([
      row.clubId
        ? this.prisma.club.findUnique({ where: { id: row.clubId }, select: { name: true } })
        : null,
      row.pcId
        ? this.prisma.pc.findUnique({ where: { id: row.pcId }, select: { number: true } })
        : null,
      row.status === EnrollmentStatus.APPROVED ? this.redis.getdel(keyKey(row.id)) : null,
    ]);
    return {
      enrollmentId: row.id,
      status: row.status,
      claimCode: row.status === EnrollmentStatus.UNCLAIMED ? row.claimCode : null,
      claimExpiresAt:
        row.status === EnrollmentStatus.UNCLAIMED
          ? (row.claimExpiresAt?.toISOString() ?? null)
          : null,
      clubName: club?.name ?? null,
      agentKey,
      pcId: row.pcId,
      pcNumber: pc?.number ?? null,
    };
  }
}
