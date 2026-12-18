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
  type PcFileListResultPayload,
  type ScannedGame,
} from '@clubpass/shared';
import { RealtimeService } from '../realtime/realtime.service';

/** Agent javobini kutish (o'yin skaneri diskni aylanadi — ekran rasmidan uzunroq) */
export const GAME_SCAN_TIMEOUT_MS = 30_000;
export const FILE_BROWSE_TIMEOUT_MS = 10_000;

interface Pending {
  pcId: string;
  /** Bir PC'ga bir vaqtda bitta skaner: keyingi so'rovlar shu javobni kutadi */
  waiters: Set<(p: GamesScanResultPayload | null) => void>;
}

interface BrowsePending {
  pcId: string;
  done: (p: PcFileListResultPayload | null) => void;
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
  private readonly browsePending = new Map<string, BrowsePending>();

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

  async browse(
    pcId: string,
    path: string | null,
    timeoutMs = FILE_BROWSE_TIMEOUT_MS,
  ): Promise<Omit<PcFileListResultPayload, 'requestId'>> {
    if (!this.realtime.isAgentOnline(pcId)) throw new ConflictException('Kompyuter ulanmagan');
    const requestId = randomUUID();
    const reply = await new Promise<PcFileListResultPayload | null>((resolve) => {
      const timer = setTimeout(() => {
        this.browsePending.delete(requestId);
        resolve(null);
      }, timeoutMs);
      timer.unref();
      this.browsePending.set(requestId, { pcId, done: resolve, timer });
      this.realtime.toAgent(pcId, ServerToAgentEvent.PcBrowseFiles, { requestId, path });
    });
    if (!reply) throw new GatewayTimeoutException('Kompyuter javob bermadi');
    return {
      path: reply.path ?? null,
      parent: reply.parent ?? null,
      roots: reply.roots,
      entries: reply.entries,
      error: reply.error ?? null,
    };
  }

  resolveBrowse(pcId: string, payload: PcFileListResultPayload): boolean {
    const p = this.browsePending.get(payload.requestId);
    if (!p || p.pcId !== pcId) return false;
    this.browsePending.delete(payload.requestId);
    clearTimeout(p.timer);
    p.done(payload);
    return true;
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
