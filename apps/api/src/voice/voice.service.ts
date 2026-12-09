import { createHash } from 'node:crypto';
import { BadGatewayException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { Env } from '../config/env';
import { REDIS } from '../infra/infra.module';

export interface VoiceAudio {
  mime: string;
  data: Buffer;
}

const CACHE_TTL_SEC = 30 * 24 * 3600;
const TIMEOUT_MS = 20_000;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

/**
 * UzbekVoice TTS: matn → audio. Natija Redis'da keshlanadi (bir ibora bir marta pullik yaratiladi),
 * bir vaqtdagi bir xil so'rovlar bitta tashqi chaqiruvga birlashtiriladi.
 */
@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);
  private readonly inflight = new Map<string, Promise<VoiceAudio>>();

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  get enabled(): boolean {
    return !!this.config.get('UZBEKVOICE_API_KEY', { infer: true });
  }

  async speech(text: string): Promise<VoiceAudio> {
    const key = this.config.get('UZBEKVOICE_API_KEY', { infer: true });
    if (!key)
      throw new NotFoundException({ message: 'Ovoz xizmati ulanmagan', code: 'VOICE_DISABLED' });
    const model = this.config.get('UZBEKVOICE_MODEL', { infer: true });
    const cacheKey =
      'voice:' +
      createHash('sha256')
        .update(model + '|' + text)
        .digest('hex');

    const [mime, data] = await Promise.all([
      this.redis.get(cacheKey + ':mime'),
      this.redis.getBuffer(cacheKey),
    ]);
    if (mime && data) return { mime, data };

    let job = this.inflight.get(cacheKey);
    if (!job) {
      job = this.synthesize(key, model, text)
        .then(async (audio) => {
          await this.redis
            .multi()
            .set(cacheKey, audio.data, 'EX', CACHE_TTL_SEC)
            .set(cacheKey + ':mime', audio.mime, 'EX', CACHE_TTL_SEC)
            .exec();
          return audio;
        })
        .finally(() => this.inflight.delete(cacheKey));
      this.inflight.set(cacheKey, job);
    }
    return job;
  }

  private async synthesize(apiKey: string, model: string, text: string): Promise<VoiceAudio> {
    const url = this.config.get('UZBEKVOICE_URL', { infer: true });
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model, blocking: 'true' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
      const type = res.headers.get('content-type') ?? '';
      // Ba'zi javoblar audio'ni to'g'ridan-to'g'ri qaytaradi, odatda — JSON ichida havola
      if (type.startsWith('audio/')) return readAudio(res, type);
      const audioUrl = findAudioUrl(await res.json());
      if (!audioUrl) throw new Error('TTS javobida audio havolasi yo‘q');
      const file = await fetch(audioUrl, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!file.ok) throw new Error(`TTS audio HTTP ${file.status}`);
      return readAudio(file, file.headers.get('content-type') ?? '', audioUrl);
    } catch (e) {
      this.logger.warn(`UzbekVoice xatosi: ${(e as Error).message}`);
      throw new BadGatewayException({ message: 'Ovoz yaratilmadi', code: 'VOICE_FAILED' });
    }
  }
}

async function readAudio(res: Response, type: string, url = ''): Promise<VoiceAudio> {
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length === 0 || data.length > MAX_AUDIO_BYTES)
    throw new Error('TTS audio hajmi noto‘g‘ri');
  const mime = type.startsWith('audio/')
    ? type.split(';')[0]!
    : url.endsWith('.mp3')
      ? 'audio/mpeg'
      : 'audio/wav';
  return { mime, data };
}

/** Javobdagi audio havolasini topadi: `result.url`, `url`, `audio_url` va h.k. (https bo'lishi shart) */
export function findAudioUrl(body: unknown): string | null {
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number): string | null => {
    if (!v || typeof v !== 'object' || depth > 3 || seen.has(v)) return null;
    seen.add(v);
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === 'string' && /url|audio|file/i.test(k) && /^https:\/\//.test(val)) {
        return val;
      }
    }
    for (const val of Object.values(v)) {
      const r = walk(val, depth + 1);
      if (r) return r;
    }
    return null;
  };
  return walk(body, 0);
}
