import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isSuspiciousAudit,
  type AuditEntryDto,
  type AuditQuery,
  type AuditVerifyResult,
} from '@clubpass/shared';
import { zonedRange } from '../common/zoned-date';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_GENESIS, auditHash, sanitizeForAudit } from './audit-hash';

type Tx = Prisma.TransactionClient;

export interface AuditRecord {
  clubId: string | null;
  actorId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  data?: unknown;
  reason?: string | null;
  ip?: string | null;
  /** Berilmasa — `SUSPICIOUS_AUDIT_ACTIONS` ro'yxatidan */
  suspicious?: boolean;
}

/** Klub (yoki platforma) zanjiri uchun advisory lock kaliti — bir vaqtda ikki yozuv bir prevHash olmasin. */
function chainLockKey(clubId: string | null): string {
  return 'audit:' + (clubId ?? 'platform');
}

/**
 * Audit jurnali: har klub uchun hash-zanjir. Yozuv o'zgartirilsa yoki o'rtadan o'chirilsa,
 * `verify()` buzilgan joyni ko'rsatadi; DB triggeri esa UPDATE/DELETE'ni umuman rad etadi.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  /** Yozuv qo'shish. `tx` berilsa — o'sha tranzaksiya ichida (amal bilan birga commit/rollback). */
  async record(entry: AuditRecord, tx?: Tx): Promise<void> {
    if (tx) return this.insert(tx, entry);
    await this.prisma.$transaction((t) => this.insert(t, entry));
  }

  /**
   * Xodimning shaxsiy hodisasi (kirish, 2FA, PIN) — u ishlaydigan har bir klub jurnaliga
   * (egasi ko'rishi uchun); hech qaysi klubda bo'lmasa — platforma zanjiriga.
   */
  async recordForUser(userId: string, entry: Omit<AuditRecord, 'clubId'>): Promise<void> {
    const staff = await this.prisma.staff.findMany({ where: { userId }, select: { clubId: true } });
    const clubIds = staff.length ? staff.map((s) => s.clubId) : [null];
    for (const clubId of clubIds) await this.record({ ...entry, clubId });
  }

  private async insert(tx: Tx, e: AuditRecord): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chainLockKey(e.clubId)}))`;
    const last = await tx.auditLog.findFirst({
      where: { clubId: e.clubId },
      orderBy: { seq: 'desc' },
      select: { hash: true },
    });
    const prevHash = last?.hash ?? AUDIT_GENESIS;
    const row = {
      clubId: e.clubId,
      actorId: e.actorId,
      action: e.action,
      targetType: e.targetType ?? null,
      targetId: e.targetId ?? null,
      data: e.data === undefined ? null : sanitizeForAudit(e.data),
      reason: e.reason?.trim() ? e.reason.trim().slice(0, 500) : null,
      ip: e.ip ?? null,
      suspicious: e.suspicious ?? isSuspiciousAudit(e.action),
      createdAt: this.clock.now(),
    };
    await tx.auditLog.create({
      data: {
        ...row,
        data: row.data === null ? Prisma.DbNull : (row.data as Prisma.InputJsonValue),
        prevHash,
        hash: auditHash(prevHash, row),
      },
    });
  }

  async list(clubId: string, q: AuditQuery, timezone: string): Promise<AuditEntryDto[]> {
    const where: Prisma.AuditLogWhereInput = { clubId };
    if (q.actorId) where.actorId = q.actorId;
    if (q.action) where.action = { startsWith: q.action };
    if (q.suspicious !== undefined) where.suspicious = q.suspicious;
    if (q.from || q.to) {
      where.createdAt = zonedRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31', timezone);
    }
    if (q.cursor) where.seq = { lt: BigInt(q.cursor) };
    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { seq: 'desc' },
      take: q.limit,
      include: { actor: { select: { id: true, login: true, firstName: true } } },
    });
    return rows.map((r) => ({
      seq: r.seq.toString(),
      action: r.action,
      actor: r.actor,
      targetType: r.targetType,
      targetId: r.targetId,
      data: r.data,
      reason: r.reason,
      ip: r.ip,
      suspicious: r.suspicious,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Zanjirni boshidan tekshiradi (sahifalab o'qiydi). */
  async verify(clubId: string | null): Promise<AuditVerifyResult> {
    let prevHash = AUDIT_GENESIS;
    let checked = 0;
    let after: bigint | undefined;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: { clubId, ...(after !== undefined ? { seq: { gt: after } } : {}) },
        orderBy: { seq: 'asc' },
        take: 1000,
      });
      for (const r of rows) {
        const expected = auditHash(prevHash, {
          clubId: r.clubId,
          actorId: r.actorId,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          data: r.data,
          reason: r.reason,
          ip: r.ip,
          suspicious: r.suspicious,
          createdAt: r.createdAt,
        });
        if (r.prevHash !== prevHash || r.hash !== expected) {
          return { ok: false, checked, brokenAt: r.seq.toString() };
        }
        prevHash = r.hash;
        checked++;
      }
      if (rows.length < 1000) return { ok: true, checked, brokenAt: null };
      after = rows[rows.length - 1]!.seq;
    }
  }
}
