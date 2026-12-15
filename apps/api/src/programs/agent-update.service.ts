import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import {
  ServerToAgentEvent,
  isAgentOutdated,
  type AgentUpdateOverview,
  type AgentUpdatePcView,
  type AgentUpdateResult,
  type AgentUpdateStatusPayload,
  type PcAgentUpdatePayload,
} from '@clubpass/shared';
import { agentRelease, type AgentRelease } from '../app-links/agent-file';
import type { Env } from '../config/env';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** «Hammasini yangilash» / tanlangan PC so'rovi shuncha turadi — oflayn PC ulanganda yangilanadi */
export const AGENT_ROLLOUT_TTL_SEC = 7 * 24 * 3600;
/** Agent yuborgan oxirgi holat */
const STATUS_TTL_SEC = 24 * 3600;

const rolloutKey = (clubId: string) => 'agentupd:club:' + clubId;
const wantKey = (pcId: string) => 'agentupd:want:' + pcId;
const statusKey = (pcId: string) => 'agentupd:pc:' + pcId;

type StoredStatus = NonNullable<AgentUpdatePcView['update']>;

/**
 * Agentni masofadan yangilash: server arxiv versiyasi va sha256'ini (`agent-file.ts`) agentga
 * `pc.agentUpdate` bilan yuboradi; agent arxivni `GET app/agent/download`dan yuklab, xesh mos
 * kelsa sessiyasiz paytda o'rnatadi va holatni `agent.updateStatus` bilan xabar qiladi.
 * Oflayn PC'lar uchun so'rov Redis'da turadi va `agent.info` (ulanish)da yuboriladi.
 */
@Injectable()
export class AgentUpdateService {
  private readonly logger = new Logger(AgentUpdateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  private release(): Promise<AgentRelease | null> {
    return agentRelease({
      AGENT_DOWNLOAD_URL: this.config.get('AGENT_DOWNLOAD_URL', { infer: true }),
      AGENT_DOWNLOAD_FILE: this.config.get('AGENT_DOWNLOAD_FILE', { infer: true }),
    }).catch((err: unknown) => {
      this.logger.warn('Agent arxivi o‘qilmadi: ' + (err as Error).message);
      return null;
    });
  }

  private payload(r: AgentRelease): PcAgentUpdatePayload {
    return { version: r.version, sha256: r.sha256 };
  }

  async overview(clubId: string): Promise<AgentUpdateOverview> {
    const [release, rollout, pcs] = await Promise.all([
      this.release(),
      this.redis.get(rolloutKey(clubId)),
      this.prisma.pc.findMany({
        where: { clubId, agentKeyHash: { not: null } },
        select: { id: true, number: true, hostname: true, agentVersion: true },
        orderBy: { number: 'asc' },
      }),
    ]);
    const statuses = pcs.length ? await this.redis.mget(pcs.map((p) => statusKey(p.id))) : [];
    return {
      latest: release && { version: release.version, sizeBytes: release.sizeBytes },
      rolloutVersion: rollout,
      pcs: pcs.map((p, i) => ({
        pcId: p.id,
        number: p.number,
        hostname: p.hostname,
        agentVersion: p.agentVersion,
        online: this.realtime.isAgentOnline(p.id),
        outdated: isAgentOutdated(p.agentVersion, release?.version),
        update: parseStatus(statuses[i]),
      })),
    };
  }

  /** Yangilashni boshlash: onlayn eskirgan PC'larga darhol, oflaynlarga — ulanganda */
  async start(clubId: string, pcIds?: string[]): Promise<AgentUpdateResult> {
    const release = await this.release();
    if (!release) {
      throw new ServiceUnavailableException({
        code: 'AGENT_UPDATE_UNAVAILABLE',
        message: "Serverda agent arxivi (versiya fayli bilan) yo'q",
      });
    }
    const pcs = await this.prisma.pc.findMany({
      where: { clubId, agentKeyHash: { not: null }, ...(pcIds && { id: { in: pcIds } }) },
      select: { id: true, agentVersion: true },
    });
    const targets = pcs.filter((p) => isAgentOutdated(p.agentVersion, release.version));
    if (pcIds) {
      const tx = this.redis.multi();
      for (const p of targets) tx.set(wantKey(p.id), release.version, 'EX', AGENT_ROLLOUT_TTL_SEC);
      await tx.exec();
    } else {
      await this.redis.set(rolloutKey(clubId), release.version, 'EX', AGENT_ROLLOUT_TTL_SEC);
    }
    let sent = 0;
    for (const p of targets) {
      if (!this.realtime.isAgentOnline(p.id)) continue;
      this.realtime.toAgent(p.id, ServerToAgentEvent.PcAgentUpdate, this.payload(release));
      sent++;
    }
    this.logger.log(
      `Agent yangilanishi ${release.version}: klub ${clubId}, yuborildi ${sent}/${targets.length}`,
    );
    return { sent, queued: targets.length - sent };
  }

  /** Oxirgi holatlar (super admin kompyuterlar ro'yxati uchun) */
  async statuses(pcIds: string[]): Promise<Map<string, AgentUpdatePcView['update']>> {
    if (pcIds.length === 0) return new Map();
    const raw = await this.redis.mget(pcIds.map(statusKey));
    return new Map(pcIds.map((id, i) => [id, parseStatus(raw[i])]));
  }

  /** Agent ulandi (`agent.info`): so'rov kutilayotgan va versiyasi eski bo'lsa — yangilash buyrug'i */
  async onAgentConnected(
    pcId: string,
    clubId: string,
    agentVersion: string | null | undefined,
  ): Promise<void> {
    const [rollout, want] = await this.redis.mget(rolloutKey(clubId), wantKey(pcId));
    if (!rollout && !want) return;
    const release = await this.release();
    if (!release) return;
    if (!isAgentOutdated(agentVersion, release.version)) {
      if (want) await this.redis.del(wantKey(pcId));
      return;
    }
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcAgentUpdate, this.payload(release));
  }

  async recordStatus(pcId: string, clubId: string, p: AgentUpdateStatusPayload): Promise<void> {
    const value: StoredStatus = {
      version: p.version,
      state: p.state,
      error: p.error ?? null,
      at: this.clock.now().toISOString(),
    };
    await this.redis.set(statusKey(pcId), JSON.stringify(value), 'EX', STATUS_TTL_SEC);
    if (p.state === 'FAILED') this.logger.warn(`Agent ${pcId} yangilanmadi: ${p.error ?? '?'}`);
    this.realtime.pcInfo(pcId, clubId);
  }
}

function parseStatus(raw: string | null | undefined): AgentUpdatePcView['update'] {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredStatus;
  } catch {
    return null;
  }
}
