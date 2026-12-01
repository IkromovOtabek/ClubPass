import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { PcStatus, SessionStatus } from '@prisma/client';
import {
  AgentToServerEvent,
  ServerToAgentEvent,
  SessionEndReason,
  WsNamespace,
  agentHelloSchema,
  sessionEndRequestSchema,
  type AgentReadyPayload,
  type SessionStartPayload,
} from '@clubpass/shared';
import type { Namespace, Socket } from 'socket.io';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { hashAgentKey, signPaidUntil } from '../realtime/agent-key';
import { parseAgentPin } from '../clubs/agent-pin';
import { clubAgentsRoom, pcRoom, RealtimeService } from '../realtime/realtime.service';
import { SessionsService } from './sessions.service';

interface AgentSocketData {
  pcId?: string;
  clubId?: string;
}
type AgentSocket = Socket & { data: AgentSocketData };

/** PC agentlari: `auth: { agentKey }` bilan ulanadi. */
@WebSocketGateway({ namespace: WsNamespace.Agent })
export class AgentGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(AgentGateway.name);
  private qrTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly sessions: SessionsService,
    private readonly clock: ClockService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  afterInit(ns: Namespace): void {
    this.realtime.bindAgentNamespace(ns);
    // Bo'sh PC'lar QR'i muddati tugashidan oldin yangilanadi
    const ttl = this.config.get('QR_TOKEN_TTL_SEC', { infer: true });
    const every = Math.max(5, ttl - 10) * 1000;
    this.qrTimer = setInterval(() => void this.rotateIdleQr(), every);
    this.qrTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.qrTimer) clearInterval(this.qrTimer);
  }

  async handleConnection(socket: AgentSocket): Promise<void> {
    try {
      const agentKey: unknown = socket.handshake.auth?.agentKey;
      if (typeof agentKey !== 'string' || agentKey.length < 8 || agentKey.length > 128) {
        throw new Error("agentKey yo'q");
      }
      const pc = await this.prisma.pc.findUnique({
        where: { agentKeyHash: hashAgentKey(agentKey) },
        include: {
          club: { select: { name: true, agentPinHash: true } },
          zone: { select: { name: true } },
        },
      });
      if (!pc) throw new Error("agentKey noto'g'ri");

      socket.data.pcId = pc.id;
      socket.data.clubId = pc.clubId;
      await socket.join([pcRoom(pc.id), clubAgentsRoom(pc.clubId)]);
      this.realtime.registerAgent(pc.id, socket.id);

      const active = await this.prisma.session.findFirst({
        where: { pcId: pc.id, status: SessionStatus.ACTIVE },
      });
      const status =
        pc.status === PcStatus.MAINTENANCE
          ? PcStatus.MAINTENANCE
          : active
            ? PcStatus.IN_USE
            : PcStatus.IDLE;
      const updated = await this.prisma.pc.update({
        where: { id: pc.id },
        data: { status, lastSeenAt: this.clock.now() },
      });

      const ready: AgentReadyPayload = {
        pcId: pc.id,
        number: pc.number,
        clubName: pc.club.name,
        zoneName: pc.zone.name,
        status,
        config: { adminPin: parseAgentPin(pc.club.agentPinHash) },
      };
      socket.emit(ServerToAgentEvent.Ready, ready);

      if (active) {
        // Qayta ulanish: agentga joriy sessiya holati (paidUntil o'tgan bo'lsa agent qulflanadi)
        const wallet = await this.prisma.wallet.findUniqueOrThrow({
          where: { userId: active.userId },
        });
        const resync: SessionStartPayload = {
          sessionId: active.id,
          startedAt: active.startedAt.toISOString(),
          paidUntil: active.paidUntil.toISOString(),
          balance: wallet.balance.toString(),
          pricePerMinute: active.pricePerMinute.toString(),
          signature: signPaidUntil(pc.agentKeyHash ?? '', pc.id, active.id, active.paidUntil),
          serverTime: this.clock.now().toISOString(),
        };
        socket.emit(ServerToAgentEvent.SessionStart, resync);
      } else if (status === PcStatus.IDLE) {
        await this.sessions.reissueQr(pc.id);
      }
      this.sessions.emitPc(pc.id, pc.clubId, updated.status, updated.lastSeenAt);
      this.logger.log('Agent ulandi: PC #' + pc.number + ' (' + pc.club.name + ')');
    } catch (err) {
      this.logger.warn('Agent ulanishi rad etildi: ' + (err as Error).message);
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: AgentSocket): Promise<void> {
    const { pcId, clubId } = socket.data;
    if (!pcId || !clubId) return;
    if (!this.realtime.unregisterAgent(pcId, socket.id)) return; // yangi ulanish o'rnini egallagan

    // Nest bu metoddagi rad etilgan promise'ni ushlamaydi (masalan, server yopilayotganda
    // Prisma allaqachon uzilgan bo'ladi) — shuning uchun xatoni shu yerda ushlaymiz.
    try {
      // Faol sessiya bo'lsa IN_USE qoladi: billing keyingi daqiqada AGENT_OFFLINE bilan yopadi
      const res = await this.prisma.pc.updateMany({
        where: { id: pcId, status: PcStatus.IDLE },
        data: { status: PcStatus.OFFLINE },
      });
      if (res.count === 1) {
        const pc = await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId } });
        this.sessions.emitPc(pcId, clubId, pc.status, pc.lastSeenAt);
      }
    } catch (err) {
      this.logger.warn('PC ' + pcId + " OFFLINE holatiga o'tkazilmadi: " + (err as Error).message);
    }
  }

  @SubscribeMessage(AgentToServerEvent.Hello)
  async hello(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentHelloSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    this.logger.log('Agent ' + socket.data.pcId + ' versiya ' + parsed.data.version);
    return { ok: true };
  }

  @SubscribeMessage(AgentToServerEvent.Heartbeat)
  async heartbeat(@ConnectedSocket() socket: AgentSocket) {
    if (!socket.data.pcId) return { ok: false };
    await this.prisma.pc.update({
      where: { id: socket.data.pcId },
      data: { lastSeenAt: this.clock.now() },
    });
    return { ok: true, serverTime: this.clock.now().toISOString() };
  }

  /** Mijoz agent ekranidagi "Tugatish" tugmasini bosdi. */
  @SubscribeMessage(AgentToServerEvent.SessionEndRequest)
  async endRequest(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = sessionEndRequestSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    const session = await this.prisma.session.findFirst({
      where: { id: parsed.data.sessionId, pcId: socket.data.pcId, status: SessionStatus.ACTIVE },
      select: { id: true },
    });
    if (!session) return { ok: false };
    await this.sessions.end(session.id, SessionEndReason.AgentRequest);
    return { ok: true };
  }

  private async rotateIdleQr(): Promise<void> {
    const online = this.realtime.onlinePcIds();
    if (online.length === 0) return;
    const idle = await this.prisma.pc.findMany({
      where: { id: { in: online }, status: PcStatus.IDLE },
      select: { id: true },
    });
    for (const pc of idle) await this.sessions.reissueQr(pc.id);
  }
}
