import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PcStatus } from '@prisma/client';
import { AGENT_PAIRING_ALPHABET, AGENT_PAIRING_CODE_LENGTH } from '@clubpass/shared';
import type Redis from 'ioredis';
import { randomInt } from 'node:crypto';
import type { Env } from '../config/env';
import { ClockService, REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { generateAgentKey, hashAgentKey } from '../realtime/agent-key';
import { RealtimeService } from '../realtime/realtime.service';

const codeKey = (code: string) => 'pair:c:' + code;
const pcKey = (pcId: string) => 'pair:pc:' + pcId;

/**
 * Agentni ro'yxatdan o'tkazish: admin PC uchun bir martalik kod oladi, agent o'rnatilganda shu kodni
 * kiritadi va o'z kalitini oladi. Kalit faqat agentga bir marta beriladi, DB'da hash saqlanadi.
 */
@Injectable()
export class AgentPairingService {
  private readonly logger = new Logger(AgentPairingService.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService<Env, true>,
    private readonly clock: ClockService,
  ) {}

  /** Yangi kod; shu PC'ning oldingi kodi bekor bo'ladi. */
  async issue(pcId: string): Promise<{ code: string; expiresAt: string }> {
    const ttl = this.config.get('AGENT_PAIRING_TTL_SEC', { infer: true });
    let code = '';
    // To'qnashuv ehtimoli juda kichik (31^8), lekin band kodni ustidan yozmaymiz
    for (let i = 0; i < 5 && !code; i++) {
      const candidate = randomCode();
      const ok = await this.redis.set(codeKey(candidate), pcId, 'EX', ttl, 'NX');
      if (ok) code = candidate;
    }
    if (!code) throw new Error("Ro'yxatdan o'tish kodi yaratilmadi");

    const prev = await this.redis.set(pcKey(pcId), code, 'EX', ttl, 'GET');
    if (prev && prev !== code) await this.redis.del(codeKey(prev));
    return { code, expiresAt: new Date(this.clock.now().getTime() + ttl * 1000).toISOString() };
  }

  /** Kodni ishlatib, PC'ga yangi agent kaliti beradi (eski kalit bekor, ulangan agent uziladi). */
  async pair(code: string, hostname?: string) {
    const pcId = await this.redis.getdel(codeKey(code));
    if (!pcId) throw new GoneException("Kod noto'g'ri yoki muddati o'tgan");
    await this.redis.del(pcKey(pcId));

    const pc = await this.prisma.pc.findUnique({
      where: { id: pcId },
      include: { club: { select: { name: true } } },
    });
    if (!pc || pc.archivedAt) throw new NotFoundException("Kompyuter o'chirilgan");
    if (pc.status === PcStatus.IN_USE) {
      throw new ConflictException("Kompyuter band — sessiya tugagach qayta urinib ko'ring");
    }
    const agentKey = generateAgentKey();
    await this.prisma.pc.update({
      where: { id: pcId },
      data: { agentKeyHash: hashAgentKey(agentKey) },
    });
    this.realtime.disconnectAgent(pcId);
    this.logger.log(
      "Agent ro'yxatdan o'tdi: PC #" +
        pc.number +
        ' (' +
        pc.club.name +
        ')' +
        (hostname ? ', ' + hostname : ''),
    );
    return { pcId, pcNumber: pc.number, clubName: pc.club.name, agentKey };
  }
}

function randomCode(): string {
  let s = '';
  for (let i = 0; i < AGENT_PAIRING_CODE_LENGTH; i++) {
    s += AGENT_PAIRING_ALPHABET[randomInt(AGENT_PAIRING_ALPHABET.length)];
  }
  return s;
}
