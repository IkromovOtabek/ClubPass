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
  agentHealthSchema,
  agentChatSendSchema,
  agentCodeLoginSchema,
  agentHelloSchema,
  deviceInfoSchema,
  lanScanResultSchema,
  clubAccessState,
  isClubUsable,
  orderCreateSchema,
  pcIssues,
  sessionEndRequestSchema,
  type AgentReadyPayload,
  agentAppUsageSchema,
  agentScreenshotSchema,
  agentScreenStatusSchema,
  gamesScanResultSchema,
  pcFileListResultSchema,
  parsePcSecurity,
  cameraDiscoverResultSchema,
  cameraProbeResultSchema,
  cameraStatusSchema,
  agentUpdateStatusSchema,
} from '@clubpass/shared';
import type { Namespace, Socket } from 'socket.io';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from '../programs/programs.service';
import { ScreenshotService } from '../programs/screenshot.service';
import { ScreenViewService } from '../programs/screen-view.service';
import { GameScanService } from '../programs/game-scan.service';
import { GameAutoImportService } from '../programs/game-auto-import.service';
import { AgentUpdateService } from '../programs/agent-update.service';
import { CamerasService } from '../cameras/cameras.service';
import { clientIp } from '../common/client-ip';
import { LanService } from '../enrollment/lan.service';
import { hashAgentKey } from '../realtime/agent-key';
import { HttpException } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service';
import { parseAgentPin } from '../clubs/agent-pin';
import { OrdersService } from '../orders/orders.service';
import { clubAgentsRoom, pcRoom, RealtimeService } from '../realtime/realtime.service';
import { PcPowerService } from './pc-power.service';
import { ChatService } from '../chat/chat.service';
import { NewsService } from '../news/news.service';
import { BannersService } from '../banners/banners.service';
import { AccessCodesService } from './access-codes.service';
import { CHARGE_LEAD_MS, SessionsService } from './sessions.service';

interface AgentSocketData {
  pcId?: string;
  clubId?: string;
  publicIp?: string | null;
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
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly power: PcPowerService,
    private readonly lan: LanService,
    private readonly accessCodes: AccessCodesService,
    private readonly news: NewsService,
    private readonly banners: BannersService,
    private readonly chat: ChatService,
    private readonly programs: ProgramsService,
    private readonly screenshots: ScreenshotService,
    private readonly screen: ScreenViewService,
    private readonly gameScan: GameScanService,
    private readonly autoImport: GameAutoImportService,
    private readonly agentUpdates: AgentUpdateService,
    private readonly cameras: CamerasService,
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
          club: {
            select: {
              name: true,
              agentPinHash: true,
              pcBackground: true,
              pcTheme: true,
              pcThemeOptions: true,
              pcSecurity: true,
              status: true,
              trialEndsAt: true,
              glavniyLinkedAt: true,
            },
          },
          zone: { select: { name: true } },
        },
      });
      if (!pc) throw new Error("agentKey noto'g'ri");
      // To'xtatilgan yoki sinov muddati tugagan klub agentlari ulanmaydi
      if (!isClubUsable(clubAccessState(pc.club, this.clock.now()))) {
        throw new Error('Klub bloklangan');
      }
      // Kompyuterlar glavniyga ulanadi; bulutda ham ochilsa pul ikki joyda hisoblanardi
      if (pc.club.glavniyLinkedAt) throw new Error('Klub glavniydan boshqariladi');

      socket.data.pcId = pc.id;
      socket.data.clubId = pc.clubId;
      socket.data.publicIp = clientIp(socket.handshake.address, socket.handshake.headers);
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
        data: { status, lastSeenAt: this.clock.now(), publicIp: socket.data.publicIp },
      });

      const ready: AgentReadyPayload = {
        pcId: pc.id,
        number: pc.number,
        clubName: pc.club.name,
        zoneName: pc.zone.name,
        status,
        config: {
          adminPin: parseAgentPin(pc.club.agentPinHash),
          background: pc.club.pcBackground,
          theme: pc.club.pcTheme,
          themeOptions: pc.club.pcThemeOptions,
          blockedApps: await this.programs.blockedNames(pc.clubId),
          pcSecurity: parsePcSecurity(pc.club.pcSecurity),
          offline: this.config.get('OFFLINE_MODE', { infer: true }) || undefined,
        },
      };
      socket.emit(ServerToAgentEvent.Ready, ready);

      if (active?.pausedAt) {
        // Pauzadagi sessiya: PC qulf qoladi (davom ettirilganda session.start yuboriladi)
        socket.emit(ServerToAgentEvent.PcLock, { maintenance: false, paused: true });
      } else if (active) {
        // Qayta ulanish: uzilish paytida paidUntil o'tgan (yoki yaqin) bo'lsa — avval keyingi daqiqa
        // (hozirdan boshlab), keyin resync. Aks holda agent eski paidUntil bilan darhol qulflanardi.
        let current = active;
        if (current.paidUntil.getTime() - this.clock.now().getTime() <= CHARGE_LEAD_MS) {
          await this.sessions.chargeNextMinute(current.id);
          current = await this.prisma.session.findUniqueOrThrow({ where: { id: current.id } });
        }
        if (current.status === SessionStatus.ACTIVE) {
          const wallet = current.userId
            ? await this.prisma.wallet.findUnique({ where: { userId: current.userId } })
            : null;
          const resync = this.sessions.startPayload(
            current,
            (wallet?.balance ?? 0n) + (wallet?.bonusBalance ?? 0n),
            pc.agentKeyHash,
          );
          socket.emit(ServerToAgentEvent.SessionStart, resync);
          // Uzilish paytida yozilgan (masalan, xodim yozgan) buyurtmalar ham «Buyurtmalarim»ga qaytadi
          for (const o of await this.orders.forSession(current.id)) {
            socket.emit(ServerToAgentEvent.OrderUpdated, o);
          }
        }
      } else if (status === PcStatus.IDLE) {
        await this.sessions.reissueQr(pc.id);
      }
      this.sessions.emitPc(pc.id, pc.clubId, updated.status, updated.lastSeenAt);
      this.logger.log('Agent ulandi: PC #' + pc.number + ' (' + pc.club.name + ')');
      // Admin o'chiq PC'ga sessiya ochgan bo'lsa (yoqib ochish) — endi ochiladi
      await this.power.onAgentReady(pc.id, status);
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
      // Faol sessiya bo'lsa IN_USE qoladi: billing 3 daqiqa kutadi, qaytmasa AGENT_OFFLINE bilan yopadi
      await this.prisma.pc.updateMany({
        where: { id: pcId, status: PcStatus.IDLE },
        data: { status: PcStatus.OFFLINE },
      });
      // MAINTENANCE/IN_USE holati saqlanadi, lekin panel agent uzilganini bilishi kerak
      const pc = await this.prisma.pc.findUniqueOrThrow({ where: { id: pcId } });
      this.sessions.emitPc(pcId, clubId, pc.status, pc.lastSeenAt);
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

  /** Kompyuter holati: saqlanadi (MAC alohida), admin panelga nosozliklar bilan yuboriladi. */
  @SubscribeMessage(AgentToServerEvent.Health)
  async health(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentHealthSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    const { macAddress, ...health } = parsed.data;
    const at = this.clock.now();
    await this.prisma.pc.update({
      where: { id: pcId },
      data: { health, healthAt: at, lastSeenAt: at, ...(macAddress && { macAddress }) },
    });
    this.realtime.pcHealth({
      pcId,
      clubId,
      health,
      issues: pcIssues(health),
      at: at.toISOString(),
    });
    return { ok: true };
  }

  /** Kompyuter ma'lumoti (har ulanishda): nom, tarmoq, apparat */
  @SubscribeMessage(AgentToServerEvent.Info)
  async info(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = deviceInfoSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    await this.lan.saveInfo(pcId, clubId, parsed.data, socket.data.publicIp ?? null);
    // Haqiqiy (Windows) agent — o'yinlarni avtomatik topib katalogga qo'shamiz (12 soatda bir)
    await this.autoImport.onAgentInfo(pcId, clubId).catch(() => undefined);
    // «Yangilash» so'ralgan bo'lsa va versiya eski — buyruq (oflayn paytda bosilgan bo'lishi mumkin)
    await this.agentUpdates
      .onAgentConnected(pcId, clubId, parsed.data.agentVersion)
      .catch(() => undefined);
    return { ok: true };
  }

  /** Agent yangilanishi holati (`pc.agentUpdate` javobi) */
  @SubscribeMessage(AgentToServerEvent.UpdateStatus)
  async updateStatus(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentUpdateStatusSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    await this.agentUpdates.recordStatus(pcId, clubId, parsed.data);
    return { ok: true };
  }

  /** LAN skaneri natijasi */
  @SubscribeMessage(AgentToServerEvent.LanScanResult)
  async lanScanResult(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = lanScanResultSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    return { ok: await this.lan.ingest(pcId, clubId, parsed.data) };
  }

  /** Har daqiqalik dasturlar hisoboti (statistika va admin uchun jonli ro'yxat). */
  @SubscribeMessage(AgentToServerEvent.AppUsage)
  async appUsage(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentAppUsageSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    try {
      await this.programs.report(socket.data.pcId, parsed.data.apps);
      return { ok: true };
    } catch (err) {
      this.logger.warn('Dasturlar hisoboti saqlanmadi: ' + String(err));
      return { ok: false };
    }
  }

  /** Ekran rasmi (`pc.screenshot` javobi). */
  @SubscribeMessage(AgentToServerEvent.Screenshot)
  screenshot(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentScreenshotSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    return { ok: this.screenshots.resolve(socket.data.pcId, parsed.data) };
  }

  /** Ekran oqimi holati (`pc.screenStream` javobi). */
  @SubscribeMessage(AgentToServerEvent.ScreenStatus)
  screenStatus(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentScreenStatusSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    this.screen.status(pcId, clubId, parsed.data);
    return { ok: true };
  }

  /** O'rnatilgan o'yinlar ro'yxati (`pc.scanGames` javobi). */
  @SubscribeMessage(AgentToServerEvent.GamesScanResult)
  gamesScanResult(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = gamesScanResultSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    return { ok: this.gameScan.resolve(socket.data.pcId, parsed.data) };
  }

  @SubscribeMessage(AgentToServerEvent.FileList)
  fileList(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = pcFileListResultSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    return { ok: this.gameScan.resolveBrowse(socket.data.pcId, parsed.data) };
  }

  /** Kamera tekshiruvi natijasi (`camera.probe` javobi). */
  @SubscribeMessage(AgentToServerEvent.CameraProbeResult)
  cameraProbeResult(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = cameraProbeResultSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    return { ok: this.cameras.resolveProbe(socket.data.pcId, parsed.data) };
  }

  /** Tarmoqda topilgan kameralar (`camera.discover` javobi). */
  @SubscribeMessage(AgentToServerEvent.CameraDiscoverResult)
  cameraDiscoverResult(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = cameraDiscoverResultSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false };
    return { ok: this.cameras.resolveDiscover(socket.data.pcId, parsed.data) };
  }

  /** Kamera oqimi holati (relay agentdan). */
  @SubscribeMessage(AgentToServerEvent.CameraStatus)
  async cameraStatus(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = cameraStatusSchema.safeParse(body);
    const { pcId, clubId } = socket.data;
    if (!parsed.success || !pcId || !clubId) return { ok: false };
    return { ok: await this.cameras.ingestStatus(pcId, clubId, parsed.data) };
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

  /** Qulf ekranida kassir bergan bir martalik kod */
  @SubscribeMessage(AgentToServerEvent.CodeLogin)
  async codeLogin(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentCodeLoginSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false, error: 'Kod 6 ta raqam' };
    try {
      await this.accessCodes.login(socket.data.pcId, parsed.data.code);
      return { ok: true };
    } catch (err) {
      return this.ackError(err, 'Kod bilan kirilmadi');
    }
  }

  private ackError(err: unknown, logPrefix: string) {
    if (err instanceof HttpException) {
      const res = err.getResponse();
      const message =
        typeof res === 'object' && res && 'message' in res ? res.message : err.message;
      return { ok: false, status: err.getStatus(), error: String(message) };
    }
    this.logger.error(logPrefix + ': ' + String(err));
    return { ok: false, error: 'Server xatosi' };
  }

  /** Kompyuterdan xodimga xabar yoki "admin chaqirish" */
  @SubscribeMessage(AgentToServerEvent.ChatSend)
  async chatSend(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = agentChatSendSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false, error: 'Xabar bo‘sh' };
    try {
      const messages = await this.chat.sendFromPc(
        socket.data.pcId,
        parsed.data.body ?? '',
        parsed.data.isCall ?? false,
      );
      return { ok: true, messages };
    } catch (err) {
      return this.ackError(err, 'Chat xabari yozilmadi');
    }
  }

  @SubscribeMessage(AgentToServerEvent.ChatHistory)
  async chatHistory(@ConnectedSocket() socket: AgentSocket) {
    if (!socket.data.pcId) return { ok: false };
    return { ok: true, messages: await this.chat.historyForPc(socket.data.pcId) };
  }

  /** Launcher o'yinlari va bar menyusi */
  @SubscribeMessage(AgentToServerEvent.CatalogGet)
  async catalogGet(@ConnectedSocket() socket: AgentSocket) {
    if (!socket.data.clubId) return { ok: false };
    const [catalog, news, banners] = await Promise.all([
      this.catalog.forAgent(socket.data.clubId),
      this.news.forAgent(socket.data.clubId),
      this.banners.forAgent(socket.data.clubId),
    ]);
    return { ok: true, catalog: { ...catalog, news, ...banners } };
  }

  /** Mijoz kompyuterdan buyurtma berdi */
  @SubscribeMessage(AgentToServerEvent.OrderCreate)
  async orderCreate(@ConnectedSocket() socket: AgentSocket, @MessageBody() body: unknown) {
    const parsed = orderCreateSchema.safeParse(body);
    if (!parsed.success || !socket.data.pcId) return { ok: false, error: "So'rov noto'g'ri" };
    try {
      return { ok: true, order: await this.orders.createFromAgent(socket.data.pcId, parsed.data) };
    } catch (err) {
      if (err instanceof HttpException) {
        const res = err.getResponse();
        const message =
          typeof res === 'object' && res && 'message' in res ? res.message : err.message;
        return { ok: false, status: err.getStatus(), error: String(message) };
      }
      this.logger.error('Buyurtma yaratilmadi: ' + String(err));
      return { ok: false, error: 'Server xatosi' };
    }
  }

  private async rotateIdleQr(): Promise<void> {
    try {
      const online = this.realtime.onlinePcIds();
      if (online.length === 0) return;
      const idle = await this.prisma.pc.findMany({
        where: { id: { in: online }, status: PcStatus.IDLE },
        select: { id: true },
      });
      for (const pc of idle) await this.sessions.reissueQr(pc.id);
    } catch (err) {
      // Baza/Redis vaqtincha ishlamasa — keyingi aylanishda qayta urinadi
      this.logger.warn('QR yangilanmadi: ' + (err as Error).message);
    }
  }
}
