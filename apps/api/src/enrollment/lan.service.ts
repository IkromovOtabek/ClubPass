import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ServerToAgentEvent,
  hardwareChanged,
  hardwareOf,
  type DeviceHardware,
  type DeviceInfo,
  type LanScanRequestPayload,
  type LanScanResultPayload,
} from '@clubpass/shared';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** Skaner natijasi shuncha vaqt ichida kelmasa — e'tiborsiz qoldiriladi */
const SCAN_TTL_SEC = 120;
const scanKey = (scanId: string) => 'lan:scan:' + scanId;

/**
 * LAN skaneri va kompyuter ma'lumoti (agent.info).
 * Server bulutda — tarmoqni faqat klubdagi yoniq agent ko'ra oladi, shuning uchun buyruq unga beriladi.
 */
@Injectable()
export class LanService {
  private readonly logger = new Logger(LanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async startScan(clubId: string) {
    const online = this.realtime.onlinePcIds();
    // `agent.info` yuborgan (yangi versiyali, skanerni biladigan) agent ustun
    const relay =
      (await this.prisma.pc.findFirst({
        where: { clubId, id: { in: online }, hardwareAt: { not: null } },
        orderBy: { hardwareAt: 'desc' },
        select: { id: true, number: true },
      })) ??
      (await this.prisma.pc.findFirst({
        where: { clubId, id: { in: online } },
        orderBy: { lastSeenAt: 'desc' },
        select: { id: true, number: true },
      }));
    if (!relay) {
      throw new ConflictException(
        "Klubda yoniq kompyuter yo'q — tarmoqni agent o'rnatilgan kompyuter skanerlaydi",
      );
    }
    const scanId = randomUUID();
    await this.redis.set(scanKey(scanId), clubId + '|' + relay.id, 'EX', SCAN_TTL_SEC);
    const payload: LanScanRequestPayload = { scanId };
    this.realtime.toAgent(relay.id, ServerToAgentEvent.PcLanScan, payload);
    return { scanId, relayPcId: relay.id, relayPcNumber: relay.number };
  }

  /** Agentdan kelgan natija: faqat shu agentga berilgan skaner qabul qilinadi */
  async ingest(pcId: string, clubId: string, result: LanScanResultPayload): Promise<boolean> {
    const owner = await this.redis.getdel(scanKey(result.scanId));
    if (owner !== clubId + '|' + pcId) return false;
    const now = this.clock.now();
    const unique = new Map(result.devices.map((d) => [d.mac, d]));
    await this.prisma.$transaction(
      [...unique.values()].map((d) =>
        this.prisma.lanDevice.upsert({
          where: { clubId_mac: { clubId, mac: d.mac } },
          create: {
            clubId,
            mac: d.mac,
            ip: d.ip,
            hostname: d.hostname ?? null,
            seenByPcId: pcId,
            scanId: result.scanId,
            firstSeenAt: now,
            lastSeenAt: now,
          },
          update: {
            ip: d.ip,
            ...(d.hostname && { hostname: d.hostname }),
            seenByPcId: pcId,
            scanId: result.scanId,
            lastSeenAt: now,
          },
        }),
      ),
    );
    this.realtime.lanUpdated({ clubId, scanId: result.scanId, count: unique.size });
    this.logger.log('LAN skaneri: ' + unique.size + ' qurilma (' + (result.subnet ?? '?') + ')');
    return true;
  }

  /** Topilgan qurilmalar: kompyuterlar (MAC bo'yicha) va ulanish so'rovlari bilan solishtiriladi */
  async devices(clubId: string) {
    const [devices, pcs, enrollments] = await Promise.all([
      this.prisma.lanDevice.findMany({ where: { clubId } }),
      this.prisma.pc.findMany({
        where: { clubId, archivedAt: null, macAddress: { not: null } },
        select: { id: true, number: true, macAddress: true, agentKeyHash: true },
      }),
      this.prisma.pcEnrollment.findMany({
        where: { clubId, macAddress: { not: null } },
        select: { id: true, status: true, macAddress: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const pcByMac = new Map(pcs.map((p) => [p.macAddress!, p]));
    const enrByMac = new Map<string, (typeof enrollments)[number]>();
    for (const e of enrollments) if (!enrByMac.has(e.macAddress!)) enrByMac.set(e.macAddress!, e);
    const ipKey = (ip: string) => ip.split('.').reduce((a, n) => a * 256 + Number(n), 0);
    return devices
      .sort((a, b) => ipKey(a.ip) - ipKey(b.ip))
      .map((d) => {
        const pc = pcByMac.get(d.mac);
        const enr = enrByMac.get(d.mac);
        return {
          id: d.id,
          ip: d.ip,
          mac: d.mac,
          hostname: d.hostname,
          lastSeenAt: d.lastSeenAt,
          pcId: pc?.id ?? null,
          pcNumber: pc?.number ?? null,
          /** PC — ulangan kompyuter; ENROLLMENT — so'rov yuborgan; UNKNOWN — agent o'rnatilmagan */
          kind: pc?.agentKeyHash
            ? ('PC' as const)
            : enr && enr.status !== 'REJECTED'
              ? ('ENROLLMENT' as const)
              : ('UNKNOWN' as const),
        };
      });
  }

  async clearDevices(clubId: string): Promise<void> {
    await this.prisma.lanDevice.deleteMany({ where: { clubId } });
  }

  /** `agent.info`: kompyuter nomi, tarmoq va apparat; apparat o'zgarsa belgilanadi */
  async saveInfo(pcId: string, clubId: string, info: DeviceInfo, publicIp: string | null) {
    const pc = await this.prisma.pc.findUnique({ where: { id: pcId }, select: { hardware: true } });
    const next = hardwareOf(info);
    const changed = hardwareChanged(pc?.hardware as DeviceHardware | null, next);
    const now = this.clock.now();
    await this.prisma.pc.update({
      where: { id: pcId },
      data: {
        hostname: info.hostname,
        localIp: info.localIp ?? null,
        publicIp,
        connectionType: info.connectionType,
        linkSpeedMbps: info.linkSpeedMbps ?? null,
        agentVersion: info.agentVersion ?? null,
        hardware: next as Prisma.InputJsonValue,
        hardwareAt: now,
        ...(info.macAddress && { macAddress: info.macAddress }),
        ...(changed && { hardwareChangedAt: now }),
      },
    });
    this.realtime.pcInfo(pcId, clubId);
    if (changed) this.logger.warn('PC ' + pcId + " apparati o'zgardi");
  }
}
