import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Camera } from '@prisma/client';
import {
  CAMERA_BRANDS,
  CAMERA_ERROR_CODES,
  CAMERA_STATES,
  CAMERA_STREAM_LEASE_SEC,
  CAMERA_VIEW_TOKEN_TTL_SEC,
  ServerToAgentEvent,
  cameraMediaPath,
  cameraPathsFor,
  type CameraBrand,
  type CameraDiscoverResultPayload,
  type CameraErrorCode,
  type CameraInput,
  type CameraProbeInput,
  type CameraProbeRequestPayload,
  type CameraProbeResult,
  type CameraProbeResultPayload,
  type CameraState,
  type CameraStatusPayload,
  type CameraStreamPayload,
  type CameraUpdateInput,
  type CameraView,
  type CameraWatchResult,
  type DiscoveredCamera,
} from '@clubpass/shared';
import type Redis from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { decryptSecret, encryptSecret } from '../auth/totp';
import type { Env } from '../config/env';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/** Agent kameraga ulanib ko'rishi (bir nechta yo'l sinalsa ham) shu vaqtda tugaydi */
export const CAMERA_PROBE_TIMEOUT_MS = 30_000;
export const CAMERA_DISCOVER_TIMEOUT_MS = 10_000;
/** Media serverga uzatuvchi (relay) foydalanuvchi nomi */
export const MEDIA_PUBLISH_USER = 'relay';

const pubKey = (cameraId: string) => 'cam:pub:' + cameraId;
const viewKey = (token: string) => 'cam:view:' + token;
const relayKey = (cameraId: string) => 'cam:relay:' + cameraId;

interface Pending<T> {
  pcId: string;
  resolve: (p: T) => void;
  timer: NodeJS.Timeout;
}

interface Relay {
  id: string;
  number: number;
}

/** Kamera parolini saqlash kaliti JWT_SECRET'dan (TOTP siridan alohida kontekst) */
const passwordKey = (jwtSecret: string) => 'camera:' + jwtSecret;

const isBrand = (v: string): v is CameraBrand => (CAMERA_BRANDS as readonly string[]).includes(v);
const asState = (v: string | null): CameraState | null =>
  v && (CAMERA_STATES as readonly string[]).includes(v) ? (v as CameraState) : null;
const asError = (v: string | null): CameraErrorCode | null =>
  v && (CAMERA_ERROR_CODES as readonly string[]).includes(v) ? (v as CameraErrorCode) : null;

/**
 * Klub kameralari: sozlash, ulanishni tekshirish va jonli ko'rish.
 *
 * Kamera klub tarmog'ida, server bulutda — kameraga faqat klubdagi agent (relay) ulanadi:
 *  - tekshiruv/qidiruv: so'rov agentga, javob shu jarayonda kutiladi (agent ulanishlari xotirada);
 *  - ko'rish: agent RTSP oqimini media serverga (MediaMTX) uzatadi, panel WebRTC bilan oladi.
 *    Oqim ijarada (`leaseSec`): ko'ruvchi `keepalive` yubormay qo'ysa, agent o'zi to'xtatadi.
 * Media server har ulanishni `authorizeMedia()` orqali tekshiradi (bir martalik tokenlar Redis'da).
 */
@Injectable()
export class CamerasService {
  private readonly logger = new Logger(CamerasService.name);
  private readonly probes = new Map<string, Pending<CameraProbeResultPayload>>();
  private readonly discovers = new Map<string, Pending<CameraDiscoverResultPayload>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  get mediaEnabled(): boolean {
    return !!this.config.get('MEDIA_AUTH_SECRET', { infer: true });
  }

  private get secretKey(): string {
    return passwordKey(this.config.get('JWT_SECRET', { infer: true }));
  }

  view(c: Camera): CameraView {
    return {
      id: c.id,
      name: c.name,
      host: c.host,
      port: c.port,
      brand: isBrand(c.brand) ? c.brand : 'OTHER',
      path: c.path,
      channel: c.channel,
      username: c.username,
      hasPassword: !!c.passwordEnc,
      relayPcId: c.relayPcId,
      enabled: c.enabled,
      codec: c.codec,
      lastState: asState(c.lastState),
      lastError: asError(c.lastError),
      lastOkAt: c.lastOkAt?.toISOString() ?? null,
      sortOrder: c.sortOrder,
    };
  }

  // --- CRUD ---

  async list(clubId: string) {
    const cameras = await this.prisma.camera.findMany({
      where: { clubId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return { mediaEnabled: this.mediaEnabled, cameras: cameras.map((c) => this.view(c)) };
  }

  private async get(clubId: string, cameraId: string): Promise<Camera> {
    const cam = await this.prisma.camera.findFirst({ where: { id: cameraId, clubId } });
    if (!cam) throw new NotFoundException('Kamera topilmadi');
    return cam;
  }

  private async assertRelayPc(clubId: string, relayPcId: string | null | undefined) {
    if (!relayPcId) return;
    const pc = await this.prisma.pc.findFirst({
      where: { id: relayPcId, clubId, archivedAt: null },
      select: { id: true },
    });
    if (!pc) throw new NotFoundException('Kompyuter topilmadi');
  }

  private encrypt(password: string | null | undefined): string | null {
    return password ? encryptSecret(password, this.secretKey) : null;
  }

  private decrypt(enc: string | null): string | null {
    if (!enc) return null;
    try {
      return decryptSecret(enc, this.secretKey);
    } catch {
      // JWT_SECRET almashgan — parolni qayta kiritish kerak
      return null;
    }
  }

  async create(clubId: string, input: CameraInput): Promise<CameraView> {
    await this.assertRelayPc(clubId, input.relayPcId);
    const last = await this.prisma.camera.aggregate({
      where: { clubId },
      _max: { sortOrder: true },
    });
    const cam = await this.prisma.camera.create({
      data: {
        clubId,
        name: input.name,
        host: input.host,
        port: input.port,
        brand: input.brand,
        path: input.path || null,
        channel: input.channel,
        username: input.username || null,
        passwordEnc: this.encrypt(input.password),
        relayPcId: input.relayPcId ?? null,
        enabled: input.enabled,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
    });
    return this.view(cam);
  }

  async update(clubId: string, cameraId: string, input: CameraUpdateInput): Promise<CameraView> {
    const prev = await this.get(clubId, cameraId);
    if (input.relayPcId !== undefined) await this.assertRelayPc(clubId, input.relayPcId);
    // Ulanish manzili o'zgarsa — eski holat/format endi to'g'ri emas
    const target =
      (input.host !== undefined && input.host !== prev.host) ||
      (input.port !== undefined && input.port !== prev.port) ||
      (input.path !== undefined && (input.path || null) !== prev.path) ||
      (input.channel !== undefined && input.channel !== prev.channel);
    const cam = await this.prisma.camera.update({
      where: { id: cameraId },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.host !== undefined && { host: input.host }),
        ...(input.port !== undefined && { port: input.port }),
        ...(input.brand !== undefined && { brand: input.brand }),
        ...(input.path !== undefined && { path: input.path || null }),
        ...(input.channel !== undefined && { channel: input.channel }),
        ...(input.username !== undefined && { username: input.username || null }),
        ...(input.password !== undefined && { passwordEnc: this.encrypt(input.password) }),
        ...(input.relayPcId !== undefined && { relayPcId: input.relayPcId }),
        ...(input.enabled !== undefined && { enabled: input.enabled }),
        ...(target && { codec: null, lastState: null, lastError: null }),
      },
    });
    if (
      target ||
      input.password !== undefined ||
      input.username !== undefined ||
      input.enabled === false
    ) {
      await this.stopStream(cam.id);
    }
    return this.view(cam);
  }

  async remove(clubId: string, cameraId: string): Promise<void> {
    await this.get(clubId, cameraId);
    await this.stopStream(cameraId);
    await this.prisma.camera.delete({ where: { id: cameraId } });
  }

  async reorder(clubId: string, ids: string[]): Promise<void> {
    const own = await this.prisma.camera.findMany({
      where: { clubId, id: { in: ids } },
      select: { id: true },
    });
    if (own.length !== new Set(ids).size) throw new NotFoundException('Kamera topilmadi');
    await this.prisma.$transaction(
      ids.map((id, i) => this.prisma.camera.update({ where: { id }, data: { sortOrder: i } })),
    );
  }

  // --- Relay ---

  /** Oqimni uzatadigan yoniq kompyuter: tanlangani → oldingi relay → oxirgi faol */
  private async pickRelay(clubId: string, preferred: (string | null)[]): Promise<Relay | null> {
    const online = this.realtime.onlinePcIds();
    if (online.length === 0) return null;
    const pcs = await this.prisma.pc.findMany({
      where: { clubId, id: { in: online } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, number: true },
    });
    for (const id of preferred) {
      const hit = id && pcs.find((p) => p.id === id);
      if (hit) return hit;
    }
    return pcs[0] ?? null;
  }

  private noRelay(): never {
    throw new ConflictException({
      message:
        "Klubda yoniq kompyuter yo'q — kameraga klubdagi ClubPass o'rnatilgan kompyuter orqali ulaniladi",
      code: 'NO_RELAY',
    });
  }

  private request<T extends { requestId: string }>(
    map: Map<string, Pending<T>>,
    pcId: string,
    timeoutMs: number,
    send: (requestId: string) => void,
  ): Promise<T | null> {
    const requestId = randomUUID();
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        map.delete(requestId);
        resolve(null);
      }, timeoutMs);
      map.set(requestId, { pcId, resolve, timer });
      send(requestId);
    });
  }

  private settle<T extends { requestId: string }>(
    map: Map<string, Pending<T>>,
    pcId: string,
    payload: T,
  ): boolean {
    const p = map.get(payload.requestId);
    if (!p || p.pcId !== pcId) return false;
    clearTimeout(p.timer);
    map.delete(payload.requestId);
    p.resolve(payload);
    return true;
  }

  // --- Tekshiruv va qidiruv ---

  /** Kameraga relay orqali ulanib ko'radi (saqlanmagan ma'lumot bilan ham). */
  async probe(clubId: string, input: CameraProbeInput): Promise<CameraProbeResult> {
    const saved = input.cameraId ? await this.get(clubId, input.cameraId) : null;
    await this.assertRelayPc(clubId, input.relayPcId);
    const password =
      input.password !== undefined
        ? input.password || null
        : this.decrypt(saved?.passwordEnc ?? null);
    const relay = await this.pickRelay(clubId, [
      input.relayPcId ?? saved?.relayPcId ?? null,
      saved ? await this.redis.get(relayKey(saved.id)) : null,
    ]);
    if (!relay) this.noRelay();

    const paths = input.path ? [input.path] : cameraPathsFor(input.brand, input.channel);
    const reply = await this.request(
      this.probes,
      relay.id,
      CAMERA_PROBE_TIMEOUT_MS,
      (requestId) => {
        const payload: CameraProbeRequestPayload = {
          requestId,
          host: input.host,
          port: input.port,
          paths,
          username: input.username || null,
          password,
        };
        this.realtime.toAgent(relay.id, ServerToAgentEvent.CameraProbe, payload);
      },
    );
    if (!reply) {
      throw new GatewayTimeoutException(
        'PC #' + relay.number + " javob bermadi — ClubPass agenti eski bo'lishi mumkin, yangilang",
      );
    }
    if (saved && reply.ok) {
      // Tekshiruv saqlangan kamera uchun: topilgan yo'l va format yoziladi
      await this.prisma.camera.update({
        where: { id: saved.id },
        data: {
          ...(!saved.path && reply.path && { path: reply.path }),
          codec: reply.codec ?? saved.codec,
          lastError: null,
        },
      });
    }
    return {
      ok: reply.ok,
      path: reply.path ?? null,
      codec: reply.codec ?? null,
      error: reply.ok ? null : (reply.error ?? 'ERROR'),
      message: reply.message ?? null,
      relayPcNumber: relay.number,
    };
  }

  resolveProbe(pcId: string, payload: CameraProbeResultPayload): boolean {
    return this.settle(this.probes, pcId, payload);
  }

  /** Klub tarmog'idagi ONVIF kameralarni qidirish (relay orqali). */
  async discover(clubId: string): Promise<{ devices: DiscoveredCamera[]; relayPcNumber: number }> {
    const relay = await this.pickRelay(clubId, []);
    if (!relay) this.noRelay();
    const reply = await this.request(
      this.discovers,
      relay.id,
      CAMERA_DISCOVER_TIMEOUT_MS,
      (requestId) =>
        this.realtime.toAgent(relay.id, ServerToAgentEvent.CameraDiscover, { requestId }),
    );
    if (!reply) {
      throw new GatewayTimeoutException(
        'PC #' + relay.number + " javob bermadi — ClubPass agenti eski bo'lishi mumkin, yangilang",
      );
    }
    if (reply.error && reply.devices.length === 0) throw new BadGatewayException(reply.error);
    // Allaqachon qo'shilgan kameralar oxirida
    const known = new Set(
      (await this.prisma.camera.findMany({ where: { clubId }, select: { host: true } })).map(
        (c) => c.host,
      ),
    );
    const devices = [...reply.devices].sort(
      (a, b) => Number(known.has(a.ip)) - Number(known.has(b.ip)),
    );
    return { devices, relayPcNumber: relay.number };
  }

  resolveDiscover(pcId: string, payload: CameraDiscoverResultPayload): boolean {
    return this.settle(this.discovers, pcId, payload);
  }

  // --- Jonli ko'rish ---

  private publishUrl(cameraId: string, token: string): string {
    const base = this.config.get('MEDIA_PUBLISH_URL', { infer: true });
    const u = new URL(base);
    return (
      u.protocol +
      '//' +
      MEDIA_PUBLISH_USER +
      ':' +
      token +
      '@' +
      u.host +
      '/' +
      cameraMediaPath(cameraId)
    );
  }

  /** Relay'ga oqim buyrug'i (yangi yoki ijarani uzaytirish). */
  private async sendStream(cam: Camera, relay: Relay): Promise<void> {
    let token = await this.redis.get(pubKey(cam.id));
    if (!token) token = randomBytes(24).toString('base64url');
    // Token ijaradan uzoqroq yashaydi: relay qayta ulansa ham shu token bilan davom etadi
    await this.redis.set(pubKey(cam.id), token, 'EX', CAMERA_STREAM_LEASE_SEC * 3);
    await this.redis.set(relayKey(cam.id), relay.id, 'EX', CAMERA_STREAM_LEASE_SEC * 3);
    const payload: CameraStreamPayload = {
      cameraId: cam.id,
      host: cam.host,
      port: cam.port,
      path: cam.path!,
      username: cam.username,
      password: this.decrypt(cam.passwordEnc),
      publishUrl: this.publishUrl(cam.id, token),
      leaseSec: CAMERA_STREAM_LEASE_SEC,
      transcode: cam.codec === 'H265',
    };
    this.realtime.toAgent(relay.id, ServerToAgentEvent.CameraStream, payload);
  }

  private async stopStream(cameraId: string): Promise<void> {
    const relayId = await this.redis.get(relayKey(cameraId));
    await this.redis.del(pubKey(cameraId), relayKey(cameraId));
    if (relayId) this.realtime.toAgent(relayId, ServerToAgentEvent.CameraStreamStop, { cameraId });
  }

  /** Jonli ko'rishni boshlaydi: relay oqimni uzatadi, panelga media server tokeni beriladi. */
  async watch(clubId: string, cameraId: string): Promise<CameraWatchResult> {
    if (!this.mediaEnabled) {
      throw new ServiceUnavailableException({
        message: "Media server sozlanmagan (MEDIA_AUTH_SECRET) — jonli ko'rish o'chiq",
        code: 'MEDIA_DISABLED',
      });
    }
    let cam = await this.get(clubId, cameraId);
    if (!cam.enabled) throw new ConflictException('Kamera o‘chirilgan');
    const relay = await this.pickRelay(clubId, [
      cam.relayPcId,
      await this.redis.get(relayKey(cam.id)),
    ]);
    if (!relay) this.noRelay();
    if (!cam.path) {
      // Yo'l hali aniqlanmagan — brend yo'llarini sinab topamiz
      const res = await this.probe(clubId, {
        cameraId: cam.id,
        host: cam.host,
        port: cam.port,
        brand: isBrand(cam.brand) ? cam.brand : 'OTHER',
        channel: cam.channel,
        username: cam.username,
        relayPcId: relay.id,
      });
      if (!res.ok || !res.path) {
        await this.setStatus(cam, {
          state: 'error',
          error: res.error ?? 'NOT_FOUND',
          message: res.message,
        });
        throw new BadGatewayException({
          message: res.message || 'Kameraga ulanib bo‘lmadi',
          code: res.error,
        });
      }
      cam = await this.get(clubId, cameraId);
    }
    await this.sendStream(cam, relay);

    const token = randomBytes(24).toString('base64url');
    await this.redis.set(viewKey(token), cam.id, 'EX', CAMERA_VIEW_TOKEN_TTL_SEC);
    const path = cameraMediaPath(cam.id);
    return {
      cameraId: cam.id,
      path,
      token,
      whepUrl: '/media/' + path + '/whep',
      relayPcNumber: relay.number,
      leaseSec: CAMERA_STREAM_LEASE_SEC,
    };
  }

  /** Ko'ruvchi hali ochiq: ijara uzaytiriladi (relay almashgan bo'lsa — yangisiga o'tadi). */
  async keepalive(clubId: string, cameraId: string) {
    const cam = await this.get(clubId, cameraId);
    if (!cam.enabled || !cam.path) return { ok: false, state: asState(cam.lastState) };
    const relay = await this.pickRelay(clubId, [
      await this.redis.get(relayKey(cam.id)),
      cam.relayPcId,
    ]);
    if (!relay) return { ok: false, state: 'error' as const, error: 'NO_RELAY' as const };
    await this.sendStream(cam, relay);
    return {
      ok: true,
      state: asState(cam.lastState),
      error: asError(cam.lastError),
      relayPcNumber: relay.number,
    };
  }

  /** Agentdan kelgan oqim holati (faqat o'z klubi kamerasi uchun). */
  async ingestStatus(pcId: string, clubId: string, p: CameraStatusPayload): Promise<boolean> {
    const cam = await this.prisma.camera.findFirst({ where: { id: p.cameraId, clubId } });
    if (!cam) return false;
    const relayId = await this.redis.get(relayKey(cam.id));
    // Eski relay'ning kechikkan xabari joriy holatni buzmasin
    if (relayId && relayId !== pcId && p.state !== 'live') return false;
    await this.setStatus(cam, p);
    return true;
  }

  private async setStatus(
    cam: Camera,
    p: {
      state: CameraState;
      error?: CameraErrorCode | null;
      message?: string | null;
      codec?: string | null;
    },
  ): Promise<void> {
    const error = p.state === 'error' ? (p.error ?? 'ERROR') : null;
    await this.prisma.camera.update({
      where: { id: cam.id },
      data: {
        lastState: p.state,
        lastError: error,
        ...(p.state === 'live' && { lastOkAt: this.clock.now() }),
        ...(p.codec && { codec: p.codec }),
      },
    });
    this.realtime.cameraStatus({
      clubId: cam.clubId,
      cameraId: cam.id,
      state: p.state,
      error,
      message: p.message ?? null,
    });
  }

  // --- Media server autentifikatsiyasi ---

  /**
   * MediaMTX har ulanishda so'raydi. Ruxsat faqat `cam/<id>` yo'llariga:
   *  - publish — relay tokeni (Redis, ijara bilan);
   *  - read — panelga `watch()` bergan token (Basic parol, Bearer yoki `?token=`).
   */
  async authorizeMedia(req: {
    action: string;
    path: string;
    user: string;
    password: string;
    token: string;
    query: string;
  }): Promise<boolean> {
    const m = /^cam\/([0-9a-f-]{36})$/.exec(req.path);
    if (!m) return false;
    const cameraId = m[1]!;
    if (req.action === 'publish') {
      if (req.user !== MEDIA_PUBLISH_USER || !req.password) return false;
      return (await this.redis.get(pubKey(cameraId))) === req.password;
    }
    if (req.action === 'read') {
      const fromQuery = new URLSearchParams(req.query).get('token') ?? '';
      for (const t of [req.password, req.token, fromQuery]) {
        if (t && t.length <= 64 && (await this.redis.get(viewKey(t))) === cameraId) return true;
      }
      return false;
    }
    return false;
  }
}
