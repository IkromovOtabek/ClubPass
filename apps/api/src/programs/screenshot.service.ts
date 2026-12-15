import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ServerToAgentEvent, type AgentScreenshotPayload } from '@clubpass/shared';
import { ClockService } from '../infra/infra.module';
import { RealtimeService } from '../realtime/realtime.service';

/** Agent javobini kutish */
export const SCREENSHOT_TIMEOUT_MS = 15_000;

interface Pending {
  pcId: string;
  resolve: (p: AgentScreenshotPayload) => void;
  timer: NodeJS.Timeout;
}

export interface ScreenshotResult {
  /** `data:image/jpeg;base64,...` */
  image: string;
  width: number | null;
  height: number | null;
  /** `gdi` — to'liq ekranli o'yinda HUD chiqmasligi mumkin; eski agentda null */
  method: 'gpu' | 'gdi' | null;
  note: string | null;
  takenAt: string;
}

/**
 * Kompyuter ekrani rasmi: admin so'rovi agentga boradi, javob shu jarayonda kutiladi (agent
 * ulanishlari ham xotirada — MVP bitta instansiya). Rasm hech qayerda saqlanmaydi.
 */
@Injectable()
export class ScreenshotService {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly realtime: RealtimeService,
    private readonly clock: ClockService,
  ) {}

  async take(pcId: string, timeoutMs = SCREENSHOT_TIMEOUT_MS): Promise<ScreenshotResult> {
    if (!this.realtime.isAgentOnline(pcId)) throw new ConflictException('Kompyuter ulanmagan');
    const requestId = randomUUID();
    const reply = await new Promise<AgentScreenshotPayload | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(null);
      }, timeoutMs);
      this.pending.set(requestId, { pcId, resolve, timer });
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcScreenshot, { requestId });
    });
    if (!reply) throw new GatewayTimeoutException('Kompyuter javob bermadi');
    if (!reply.image) {
      throw new BadGatewayException(reply.error || 'Ekran rasmi olinmadi');
    }
    return {
      image: 'data:image/jpeg;base64,' + reply.image,
      width: reply.width ?? null,
      height: reply.height ?? null,
      method: reply.method ?? null,
      note: reply.note ?? null,
      takenAt: this.clock.now().toISOString(),
    };
  }

  /** Agent javobi: faqat shu PC'ga yuborilgan so'rov qabul qilinadi. */
  resolve(pcId: string, payload: AgentScreenshotPayload): boolean {
    const p = this.pending.get(payload.requestId);
    if (!p || p.pcId !== pcId) return false;
    clearTimeout(p.timer);
    this.pending.delete(payload.requestId);
    p.resolve(payload);
    return true;
  }
}
