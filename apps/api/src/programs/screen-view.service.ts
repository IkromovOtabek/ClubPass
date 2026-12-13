import {
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  SCREEN_DEFAULT_FPS,
  SCREEN_DEFAULT_MAX_WIDTH,
  SCREEN_STREAM_LEASE_SEC,
  SCREEN_VIEW_TOKEN_TTL_SEC,
  ServerToAgentEvent,
  isAgentOutdated,
  screenMediaPath,
  type AgentScreenStatusPayload,
  type PcInputPayload,
  type PcScreenStreamPayload,
  type ScreenInputEvent,
  type ScreenWatchResult,
} from '@clubpass/shared';
import type Redis from 'ioredis';
import { MEDIA_PUBLISH_USER } from '../cameras/cameras.service';
import type { Env } from '../config/env';
import { REDIS } from '../infra/infra.module';
import { RealtimeService } from '../realtime/realtime.service';

const FIRST_SCREEN_AGENT = '0.1.7';

export const screenPubKey = (pcId: string) => 'scr:pub:' + pcId;
export const screenViewKey = (token: string) => 'scr:view:' + token;
/** Boshqaruv ijarasi: qiymat — boshqarayotgan xodim userId (bir vaqtda bitta) */
const controlKey = (pcId: string) => 'scr:ctl:' + pcId;

/**
 * Kompyuter ekranini jonli ko'rish va masofadan boshqarish.
 * Oqim: agent Shell'i ffmpeg bilan ekranni MediaMTX'ga `scr/<pcId>` ga uzatadi (ijara bilan —
 * panel keepalive yubormay qo'ysa agent o'zi to'xtatadi). Boshqarish ijarasi Redis'da; admin WS
 * `screen.input` faqat ijara egasidan agentga o'tadi.
 */
@Injectable()
export class ScreenViewService {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  private get mediaEnabled(): boolean {
    return !!this.config.get('MEDIA_AUTH_SECRET', { infer: true });
  }

  private publishUrl(pcId: string, token: string): string {
    const u = new URL(this.config.get('MEDIA_PUBLISH_URL', { infer: true }));
    return `${u.protocol}//${MEDIA_PUBLISH_USER}:${token}@${u.host}/${screenMediaPath(pcId)}`;
  }

  /** Ko'rishni (va ixtiyoriy boshqarishni) boshlaydi; panelga media server tokeni beriladi. */
  async watch(
    { id: pcId, agentVersion }: { id: string; agentVersion: string | null },
    userId: string,
    control: boolean,
  ): Promise<ScreenWatchResult> {
    if (!this.realtime.isAgentOnline(pcId)) throw new ConflictException('Kompyuter ulanmagan');
    // Agent ulanish paytida versiyasini hali yubormagan bo'lishi mumkin.
    if (agentVersion && isAgentOutdated(agentVersion, FIRST_SCREEN_AGENT)) {
      throw new UnprocessableEntityException({
        code: 'SCREEN_AGENT_OUTDATED',
        message: `Jonli ekran uchun ushbu kompyuterdagi ClubPass Agentni ${FIRST_SCREEN_AGENT} yoki undan yangi versiyaga yangilang.`,
      });
    }
    if (!this.mediaEnabled) {
      throw new ServiceUnavailableException({
        message:
          'Jonli ekran uchun media server sozlanmagan. Tizim administratoriga murojaat qiling.',
        code: 'MEDIA_DISABLED',
      });
    }
    if (control) await this.takeControl(pcId, userId);
    await this.sendStream(pcId, control);

    const token = randomBytes(24).toString('base64url');
    await this.redis.set(screenViewKey(token), pcId, 'EX', SCREEN_VIEW_TOKEN_TTL_SEC);
    const path = screenMediaPath(pcId);
    return {
      pcId,
      path,
      token,
      whepUrl: '/media/' + path + '/whep',
      leaseSec: SCREEN_STREAM_LEASE_SEC,
      control,
    };
  }

  /** Panel hali ochiq: ijarani uzaytiradi. Boshqaruv — faqat ijara egasi uchun. */
  async keepalive(pcId: string, userId: string, control: boolean) {
    if (!this.realtime.isAgentOnline(pcId)) return { ok: false, control: false };
    const owns = control && (await this.redis.get(controlKey(pcId))) === userId;
    if (owns) await this.redis.expire(controlKey(pcId), SCREEN_STREAM_LEASE_SEC);
    await this.sendStream(pcId, owns);
    return { ok: true, control: owns };
  }

  /** Ko'rish yopildi: boshqaruvni bo'shatadi va oqimni to'xtatadi. */
  async stop(pcId: string, userId: string) {
    if ((await this.redis.get(controlKey(pcId))) === userId) await this.redis.del(controlKey(pcId));
    await this.redis.del(screenPubKey(pcId));
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcScreenStop);
    return { ok: true };
  }

  /** Admin WS'dan kiritish: faqat boshqaruv ijarasi egasi. */
  async input(pcId: string, userId: string, events: ScreenInputEvent[]): Promise<boolean> {
    if ((await this.redis.get(controlKey(pcId))) !== userId) return false;
    if (!this.realtime.isAgentOnline(pcId)) return false;
    const payload: PcInputPayload = { events };
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcInput, payload);
    return true;
  }

  /** Agentdan oqim holati — panelga. */
  status(pcId: string, clubId: string, p: AgentScreenStatusPayload): void {
    this.realtime.screenStatus({
      clubId,
      pcId,
      state: p.state,
      error: p.error,
      message: p.message,
    });
  }

  /** MediaMTX: `scr/<pcId>` uchun publish (agent tokeni) yoki read (panel tokeni). */
  async authorizeMedia(
    action: string,
    pcId: string,
    user: string,
    secrets: string[],
  ): Promise<boolean> {
    if (action === 'publish') {
      const pub = await this.redis.get(screenPubKey(pcId));
      return user === MEDIA_PUBLISH_USER && !!pub && secrets[0] === pub;
    }
    if (action === 'read') {
      for (const t of secrets) {
        if (t && t.length <= 64 && (await this.redis.get(screenViewKey(t))) === pcId) return true;
      }
    }
    return false;
  }

  private async takeControl(pcId: string, userId: string) {
    const ok = await this.redis.set(controlKey(pcId), userId, 'EX', SCREEN_STREAM_LEASE_SEC, 'NX');
    if (ok) return;
    if ((await this.redis.get(controlKey(pcId))) === userId) return;
    throw new ConflictException('Kompyuterni boshqa xodim boshqaryapti');
  }

  private async sendStream(pcId: string, control: boolean) {
    let token = await this.redis.get(screenPubKey(pcId));
    if (!token) token = randomBytes(24).toString('base64url');
    await this.redis.set(screenPubKey(pcId), token, 'EX', SCREEN_STREAM_LEASE_SEC * 3);
    const payload: PcScreenStreamPayload = {
      publishUrl: this.publishUrl(pcId, token),
      leaseSec: SCREEN_STREAM_LEASE_SEC,
      fps: SCREEN_DEFAULT_FPS,
      maxWidth: SCREEN_DEFAULT_MAX_WIDTH,
      control,
    };
    this.realtime.toAgent(pcId, ServerToAgentEvent.PcScreenStream, payload);
  }
}
