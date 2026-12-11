import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ServerToAgentEvent,
  type GamesScanResultPayload,
  type ScannedGame,
} from '@clubpass/shared';
import { RealtimeService } from '../realtime/realtime.service';

/** Agent javobini kutish (o'yin skaneri diskni aylanadi — ekran rasmidan uzunroq) */
export const GAME_SCAN_TIMEOUT_MS = 30_000;

interface Pending {
  pcId: string;
  resolve: (p: GamesScanResultPayload) => void;
  timer: NodeJS.Timeout;
}

/**
 * Kompyuterga o'rnatilgan o'yinlar: admin so'rovi agentga boradi (`pc.scanGames`), agent
 * Steam/Epic/Riot'ni skanerlab `agent.gamesScanResult` bilan qaytaradi. Javob shu jarayonda
 * kutiladi (agent ulanishlari xotirada — MVP bitta instansiya). Ro'yxat hech qayerda saqlanmaydi.
 */
@Injectable()
export class GameScanService {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly realtime: RealtimeService) {}

  async scan(pcId: string, timeoutMs = GAME_SCAN_TIMEOUT_MS): Promise<ScannedGame[]> {
    if (!this.realtime.isAgentOnline(pcId)) throw new ConflictException('Kompyuter ulanmagan');
    const requestId = randomUUID();
    const reply = await new Promise<GamesScanResultPayload | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(null);
      }, timeoutMs);
      this.pending.set(requestId, { pcId, resolve, timer });
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcScanGames, { requestId });
    });
    if (!reply) throw new GatewayTimeoutException('Kompyuter javob bermadi');
    if (reply.error) throw new BadGatewayException(reply.error);
    return reply.games;
  }

  /** Agent javobi: faqat shu PC'ga yuborilgan so'rov qabul qilinadi. */
  resolve(pcId: string, payload: GamesScanResultPayload): boolean {
    const p = this.pending.get(payload.requestId);
    if (!p || p.pcId !== pcId) return false;
    clearTimeout(p.timer);
    this.pending.delete(payload.requestId);
    p.resolve(payload);
    return true;
  }
}
