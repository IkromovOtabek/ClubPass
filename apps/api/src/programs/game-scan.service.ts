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
  /** Bir PC'ga bir vaqtda bitta skaner: keyingi so'rovlar shu javobni kutadi */
  waiters: Set<(p: GamesScanResultPayload | null) => void>;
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
    // Avto-skaner ishlab turgan bo'lsa (agent ikkinchi so'rovni o'tkazib yuboradi) — o'shani kutamiz
    let entry = [...this.pending.values()].find((p) => p.pcId === pcId);
    if (!entry) {
      const requestId = randomUUID();
      entry = { pcId, waiters: new Set() };
      this.pending.set(requestId, entry);
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcScanGames, { requestId });
    }
    const waiters = entry.waiters;
    const reply = await new Promise<GamesScanResultPayload | null>((resolve) => {
      const done = (p: GamesScanResultPayload | null) => {
        clearTimeout(timer);
        waiters.delete(done);
        resolve(p);
      };
      const timer = setTimeout(() => {
        done(null);
        // Hech kim kutmayapti — so'rovni unutamiz (kech javob e'tiborsiz)
        if (waiters.size === 0) {
          for (const [id, p] of this.pending) if (p.waiters === waiters) this.pending.delete(id);
        }
      }, timeoutMs);
      timer.unref();
      waiters.add(done);
    });
    if (!reply) throw new GatewayTimeoutException('Kompyuter javob bermadi');
    if (reply.error) throw new BadGatewayException(reply.error);
    return reply.games;
  }

  /** Agent javobi: faqat shu PC'ga yuborilgan so'rov qabul qilinadi. */
  resolve(pcId: string, payload: GamesScanResultPayload): boolean {
    const p = this.pending.get(payload.requestId);
    if (!p || p.pcId !== pcId) return false;
    this.pending.delete(payload.requestId);
    for (const w of [...p.waiters]) w(payload);
    return true;
  }
}
