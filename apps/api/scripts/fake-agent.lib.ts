/**
 * Soxta PC agenti (Node.js) — haqiqiy Windows agenti (Bosqich 4) bilan bir xil protokol.
 * scripts/fake-agent.ts (CLI) va e2e testlar ishlatadi.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  AGENT_HEARTBEAT_SEC,
  AgentToServerEvent,
  ServerToAgentEvent,
  WsNamespace,
  agentConfigSchema,
  agentReadySchema,
  pcLockSchema,
  lanScanRequestSchema,
  pcKillProcessSchema,
  pcScreenshotSchema,
  pcBrowseFilesSchema,
  pcScreenStreamSchema,
  pcInputSchema,
  pcAgentUpdateSchema,
  cameraDiscoverRequestSchema,
  cameraProbeRequestSchema,
  cameraStreamSchema,
  cameraStreamStopSchema,
  type CameraDiscoverResultPayload,
  type CameraProbeResultPayload,
  type CameraStatusPayload,
  type AgentUpdateStatusPayload,
  pcWakeSchema,
  qrTokenSchema,
  sessionEndSchema,
  sessionStartSchema,
  sessionTickSchema,
  sessionWarningSchema,
  type AgentConfigPayload,
  type AgentHealthPayload,
  type AgentScreenshotPayload,
  type GamesScanResultPayload,
  type PcFileListResultPayload,
  type DeviceInfo,
  type LanScanResultPayload,
  type CatalogPayload,
  type OrderCreatePayload,
  type OrderView,
  type AgentReadyPayload,
  type QrTokenPayload,
} from '@clubpass/shared';
import { io, type Socket } from 'socket.io-client';

export type AgentState = 'DISCONNECTED' | 'LOCKED' | 'UNLOCKED';

export interface FakeAgentOptions {
  serverUrl: string;
  agentKey: string;
  /** Heartbeat va lokal qulflash taymerlari (testlarda o'chiriladi) */
  timers?: boolean;
}

export class FakeAgent extends EventEmitter {
  state: AgentState = 'DISCONNECTED';
  pc?: AgentReadyPayload;
  qr?: QrTokenPayload;
  config?: AgentConfigPayload;
  /** Texnik xizmat ekrani (pc.lock maintenance=true yoki ready.status=MAINTENANCE) */
  maintenance = false;
  sessionId?: string;
  paidUntil?: Date;
  balance?: bigint;
  /** server vaqti - lokal vaqt (ms) */
  clockOffsetMs = 0;
  readonly log: string[] = [];

  private socket?: Socket;
  private heartbeatTimer?: NodeJS.Timeout;
  private lockTimer?: NodeJS.Timeout;
  private readonly keyHash: string;

  constructor(private readonly opts: FakeAgentOptions) {
    super();
    this.keyHash = createHash('sha256').update(opts.agentKey).digest('hex');
  }

  connect(): Promise<AgentReadyPayload> {
    return new Promise((resolve, reject) => {
      const socket = io(this.opts.serverUrl + WsNamespace.Agent, {
        auth: { agentKey: this.opts.agentKey },
        transports: ['websocket'],
        reconnection: this.opts.timers !== false,
      });
      this.socket = socket;

      socket.on('disconnect', (reason) => {
        this.record('disconnect', reason);
        // Aloqa uzildi — agent paidUntil'gacha ishlashda davom etadi (lokal taymer)
        if (this.state !== 'UNLOCKED') this.state = 'DISCONNECTED';
      });
      socket.on('connect_error', (err) => reject(err));

      socket.on(ServerToAgentEvent.Ready, (raw: unknown) => {
        this.pc = agentReadySchema.parse(raw);
        this.config = this.pc.config;
        this.maintenance = this.pc.status === 'MAINTENANCE';
        if (this.state === 'DISCONNECTED') this.state = 'LOCKED';
        this.record('ready', '#' + this.pc.number + ' ' + this.pc.status);
        this.startHeartbeat();
        resolve(this.pc);
      });
      socket.on('disconnect', () => {
        if (!this.pc) reject(new Error('Server ulanishni rad etdi'));
      });

      socket.on(ServerToAgentEvent.Config, (raw: unknown) => {
        this.config = agentConfigSchema.parse(raw);
        this.record('config', this.config.adminPin ? "PIN o'rnatildi" : "PIN yo'q");
        this.emit('config', this.config);
      });

      // Admin buyruqlari (Bosqich 4): sessiyasiz ochish, qulflash, qayta yuklash
      socket.on(ServerToAgentEvent.PcUnlock, () => {
        this.maintenance = false;
        this.state = 'UNLOCKED';
        this.record('pc.unlock', 'admin ochdi (sessiyasiz)');
        this.emit('pc.unlock');
        this.emit('unlocked');
      });
      socket.on(ServerToAgentEvent.PcLock, (raw: unknown) => {
        const p = pcLockSchema.parse(raw);
        this.maintenance = p.maintenance;
        this.record('pc.lock', p.maintenance ? 'texnik xizmat' : 'admin qulfladi');
        this.lock();
        this.emit('pc.lock', p);
      });
      socket.on(ServerToAgentEvent.PcReboot, () => {
        this.record('pc.reboot', "qayta yuklash buyrug'i (soxta agent: hech narsa qilmaydi)");
        this.emit('pc.reboot');
      });
      socket.on(ServerToAgentEvent.PcShutdown, () => {
        this.record('pc.shutdown', "o'chirish buyrug'i");
        this.emit('pc.shutdown');
      });
      socket.on(ServerToAgentEvent.PcWake, (raw: unknown) => {
        const p = pcWakeSchema.parse(raw);
        this.record('pc.wake', 'WoL -> ' + p.mac);
        this.emit('pc.wake', p);
      });

      socket.on(ServerToAgentEvent.PcKillProcess, (raw: unknown) => {
        const p = pcKillProcessSchema.parse(raw);
        this.record('pc.killProcess', p.exe);
        this.emit('pc.killProcess', p);
      });

      socket.on(ServerToAgentEvent.PcScanGames, (raw: unknown) => {
        const p = raw as { requestId: string };
        this.record('pc.scanGames', p.requestId);
        this.emit('pc.scanGames', p);
      });

      socket.on(ServerToAgentEvent.PcAgentUpdate, (raw: unknown) => {
        const p = pcAgentUpdateSchema.parse(raw);
        this.record('pc.agentUpdate', p.version);
        this.emit('pc.agentUpdate', p);
      });

      socket.on(ServerToAgentEvent.PcScreenshot, (raw: unknown) => {
        const p = pcScreenshotSchema.parse(raw);
        this.record('pc.screenshot', p.requestId);
        this.emit('pc.screenshot', p);
      });

      socket.on(ServerToAgentEvent.PcBrowseFiles, (raw: unknown) => {
        const p = pcBrowseFilesSchema.parse(raw);
        this.record('pc.browseFiles', p.path ?? '');
        this.emit('pc.browseFiles', p);
      });

      socket.on(ServerToAgentEvent.CameraProbe, (raw: unknown) => {
        const p = cameraProbeRequestSchema.parse(raw);
        this.record('camera.probe', p.host + ':' + p.port + ' ' + p.paths.join(','));
        this.emit('camera.probe', p);
      });
      socket.on(ServerToAgentEvent.CameraDiscover, (raw: unknown) => {
        const p = cameraDiscoverRequestSchema.parse(raw);
        this.record('camera.discover', p.requestId);
        this.emit('camera.discover', p);
      });
      socket.on(ServerToAgentEvent.CameraStream, (raw: unknown) => {
        const p = cameraStreamSchema.parse(raw);
        this.record('camera.stream', p.cameraId);
        this.emit('camera.stream', p);
      });
      socket.on(ServerToAgentEvent.CameraStreamStop, (raw: unknown) => {
        const p = cameraStreamStopSchema.parse(raw);
        this.record('camera.streamStop', p.cameraId);
        this.emit('camera.streamStop', p);
      });
      socket.on(ServerToAgentEvent.PcScreenStream, (raw: unknown) => {
        const p = pcScreenStreamSchema.parse(raw);
        this.record(
          'pc.screenStream',
          (p.control ? 'boshqaruv' : "ko'rish") + ' ' + p.leaseSec + ' s',
        );
        this.emit('pc.screenStream', p);
      });
      socket.on(ServerToAgentEvent.PcScreenStop, () => {
        this.record('pc.screenStop', "ekran oqimi to'xtadi");
        this.emit('pc.screenStop');
      });
      socket.on(ServerToAgentEvent.PcInput, (raw: unknown) => {
        const p = pcInputSchema.parse(raw);
        this.record('pc.input', p.events.length + ' hodisa');
        this.emit('pc.input', p);
      });
      socket.on(ServerToAgentEvent.PcLanScan, (raw: unknown) => {
        const p = lanScanRequestSchema.parse(raw);
        this.record('pc.lanScan', 'LAN skaneri ' + p.scanId);
        this.emit('pc.lanScan', p);
      });

      socket.on(ServerToAgentEvent.CatalogUpdated, () => {
        this.record('catalog.updated', "katalog o'zgardi");
        this.emit('catalog.updated');
      });
      socket.on(ServerToAgentEvent.ChatMessage, (m: unknown) => {
        this.record('chat.message', JSON.stringify(m));
        this.emit('chat.message', m);
      });

      socket.on(ServerToAgentEvent.OrderUpdated, (raw: unknown) => {
        const o = raw as OrderView;
        this.record('order.updated', o.id + ' ' + o.status + (o.paid ? " (to'langan)" : ''));
        this.emit('order.updated', o);
      });

      socket.on(ServerToAgentEvent.QrToken, (raw: unknown) => {
        this.qr = qrTokenSchema.parse(raw);
        this.record('qr', this.qr.url);
        this.emit('qr', this.qr);
      });

      socket.on(ServerToAgentEvent.SessionStart, (raw: unknown) => {
        const p = sessionStartSchema.parse(raw);
        this.syncClock(p.serverTime);
        if (!this.verify(p.sessionId, p.paidUntil, p.signature)) return;
        this.sessionId = p.sessionId;
        this.balance = BigInt(p.balance);
        this.applyPaidUntil(new Date(p.paidUntil));
        if (this.state === 'UNLOCKED') {
          this.record('session.start', p.sessionId + ' paidUntil=' + p.paidUntil);
          this.emit('unlocked', p);
        }
      });

      socket.on(ServerToAgentEvent.SessionTick, (raw: unknown) => {
        const p = sessionTickSchema.parse(raw);
        this.syncClock(p.serverTime);
        if (p.sessionId !== this.sessionId || !this.verify(p.sessionId, p.paidUntil, p.signature)) {
          return;
        }
        this.balance = BigInt(p.balance);
        this.applyPaidUntil(new Date(p.paidUntil));
        this.record('session.tick', 'balance=' + p.balance + ' paidUntil=' + p.paidUntil);
        this.emit('tick', p);
      });

      socket.on(ServerToAgentEvent.SessionWarning, (raw: unknown) => {
        const p = sessionWarningSchema.parse(raw);
        this.record('session.warning', p.minutesLeft + ' daqiqa qoldi');
        this.emit('warning', p);
      });

      socket.on(ServerToAgentEvent.SessionEnd, (raw: unknown) => {
        const p = sessionEndSchema.parse(raw);
        this.record('session.end', p.reason);
        this.lock();
        this.emit('ended', p);
      });
    });
  }

  /** Agent ekranidagi "Tugatish" tugmasi. */
  async requestEnd(): Promise<boolean> {
    if (!this.socket || !this.sessionId) return false;
    const res = (await this.socket.emitWithAck(AgentToServerEvent.SessionEndRequest, {
      sessionId: this.sessionId,
    })) as { ok: boolean };
    return res.ok;
  }

  async catalog(): Promise<CatalogPayload | undefined> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.CatalogGet, {})) as
      { ok: boolean; catalog?: CatalogPayload } | undefined;
    return res?.catalog;
  }

  /** Mijoz kompyuterdan buyurtma beradi (sessionId — joriy sessiya). */
  async order(
    input: Omit<OrderCreatePayload, 'sessionId'> & { sessionId?: string },
  ): Promise<{ ok: boolean; order?: OrderView; error?: string; status?: number }> {
    if (!this.socket) return { ok: false, error: 'ulanmagan' };
    return (await this.socket.emitWithAck(AgentToServerEvent.OrderCreate, {
      sessionId: this.sessionId,
      ...input,
    })) as { ok: boolean; order?: OrderView; error?: string; status?: number };
  }

  /** Xodimga xabar yoki "admin chaqirish" */
  async chatSend(
    body: string,
    isCall = false,
  ): Promise<{ ok: boolean; messages?: unknown[]; error?: string; status?: number }> {
    if (!this.socket) return { ok: false, error: 'ulanmagan' };
    return (await this.socket.emitWithAck(AgentToServerEvent.ChatSend, { body, isCall })) as {
      ok: boolean;
      messages?: unknown[];
      error?: string;
      status?: number;
    };
  }

  async chatHistory(): Promise<{ ok: boolean; messages?: unknown[] }> {
    if (!this.socket) return { ok: false };
    return (await this.socket.emitWithAck(AgentToServerEvent.ChatHistory, {})) as {
      ok: boolean;
      messages?: unknown[];
    };
  }

  /** Qulf ekranida bir martalik kod (kassir bergan) */
  async codeLogin(code: string): Promise<{ ok: boolean; error?: string; status?: number }> {
    if (!this.socket) return { ok: false, error: 'ulanmagan' };
    return (await this.socket.emitWithAck(AgentToServerEvent.CodeLogin, { code })) as {
      ok: boolean;
      error?: string;
      status?: number;
    };
  }

  /** Kompyuter holatini yuborish (agent.health). */
  async health(payload: AgentHealthPayload): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.Health, payload)) as
      { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  /** Kompyuter ma'lumoti (agent.info) */
  async info(payload: DeviceInfo): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.Info, payload)) as
      { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  /** LAN skaneri natijasi (agent.lanScanResult) */
  async lanScanResult(payload: LanScanResultPayload): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.LanScanResult, payload)) as
      { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  /** Ishlayotgan dasturlar (agent.appUsage) */
  async appUsage(apps: string[]): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.AppUsage, { apps })) as
      { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  /** Ekran rasmi javobi (agent.screenshot) */
  async screenshot(payload: AgentScreenshotPayload): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(AgentToServerEvent.Screenshot, payload)) as
      { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  /** O'rnatilgan o'yinlar ro'yxati (agent.gamesScanResult) */
  async gamesScanResult(payload: GamesScanResultPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.GamesScanResult, payload);
  }

  /** Fayllar ro'yxati (agent.fileList) */
  async fileList(payload: PcFileListResultPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.FileList, payload);
  }

  /** Kamera tekshiruvi / qidiruvi / oqim holati javoblari */
  async cameraProbeResult(payload: CameraProbeResultPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.CameraProbeResult, payload);
  }

  async cameraDiscoverResult(payload: CameraDiscoverResultPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.CameraDiscoverResult, payload);
  }

  async cameraStatus(payload: CameraStatusPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.CameraStatus, payload);
  }

  /** Agent yangilanishi holati (agent.updateStatus) */
  async updateStatus(payload: AgentUpdateStatusPayload): Promise<{ ok: boolean }> {
    return this.ack(AgentToServerEvent.UpdateStatus, payload);
  }

  private async ack(event: string, payload: unknown): Promise<{ ok: boolean }> {
    const res = (await this.socket?.emitWithAck(event, payload)) as { ok: boolean } | undefined;
    return res ?? { ok: false };
  }

  async heartbeat(): Promise<void> {
    await this.socket?.emitWithAck(AgentToServerEvent.Heartbeat, {});
  }

  disconnect(): void {
    clearInterval(this.heartbeatTimer);
    clearTimeout(this.lockTimer);
    this.socket?.disconnect();
    this.socket = undefined;
    this.state = 'DISCONNECTED';
  }

  /** Lokal vaqt bo'yicha qulflanish kerakmi (offline holat uchun). */
  checkLocalLock(now = Date.now()): void {
    if (
      this.state === 'UNLOCKED' &&
      this.paidUntil &&
      now + this.clockOffsetMs >= this.paidUntil.getTime()
    ) {
      this.record('lock', "paidUntil o'tdi");
      this.lock();
    }
  }

  private applyPaidUntil(paidUntil: Date): void {
    this.paidUntil = paidUntil;
    if (paidUntil.getTime() > Date.now() + this.clockOffsetMs || this.opts.timers === false) {
      this.state = 'UNLOCKED';
    }
    if (this.opts.timers !== false) {
      clearTimeout(this.lockTimer);
      const ms = paidUntil.getTime() - (Date.now() + this.clockOffsetMs);
      this.lockTimer = setTimeout(() => this.checkLocalLock(), Math.max(0, ms) + 50);
    }
    this.checkLocalLock();
  }

  private lock(): void {
    clearTimeout(this.lockTimer);
    this.state = this.socket?.connected ? 'LOCKED' : 'DISCONNECTED';
    this.sessionId = undefined;
    this.paidUntil = undefined;
    this.emit('locked');
  }

  private verify(sessionId: string, paidUntil: string, signature: string): boolean {
    if (!this.pc) return false;
    const expected = createHmac('sha256', this.keyHash)
      .update([this.pc.pcId, sessionId, String(new Date(paidUntil).getTime())].join('|'))
      .digest();
    const ok =
      /^[0-9a-f]{64}$/.test(signature) && timingSafeEqual(expected, Buffer.from(signature, 'hex'));
    if (!ok) this.record('error', "paidUntil imzosi noto'g'ri — e'tiborsiz qoldirildi");
    return ok;
  }

  private syncClock(serverTime: string): void {
    this.clockOffsetMs = new Date(serverTime).getTime() - Date.now();
  }

  private startHeartbeat(): void {
    if (this.opts.timers === false) return;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), AGENT_HEARTBEAT_SEC * 1000);
  }

  private record(event: string, detail: string): void {
    const line = event + ': ' + detail;
    this.log.push(line);
    this.emit('log', line);
  }
}
