import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createPublicKey,
  verify as verifySignature,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import type { Env } from '../../config/env';

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
/** Soatlar farqi uchun ruxsat, soniya */
const CLOCK_SKEW_SEC = 60;

export interface GoogleIdentity {
  sub: string;
  email: string | null;
  name: string | null;
}

interface GoogleClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  given_name?: string;
  name?: string;
}

type Jwk = JsonWebKey & { kid?: string };

/**
 * Google `idToken` (ilovadagi Google Sign-In) tekshiruvi: RS256 imzo Google ochiq kalitlari bilan,
 * `aud` — bizning Client ID'lardan biri (iOS/Android/Web), `iss`, `exp`.
 */
@Injectable()
export class GoogleIdTokenService {
  private readonly logger = new Logger(GoogleIdTokenService.name);
  private keys: { byKid: Map<string, KeyObject>; expiresAt: number } | null = null;
  private lastFetchAt = 0;

  constructor(private readonly config: ConfigService<Env, true>) {}

  get clientIds(): string[] {
    return (this.config.get('GOOGLE_CLIENT_IDS', { infer: true }) ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    const audience = this.clientIds;
    if (!audience.length) throw new ServiceUnavailableException('Google bilan kirish sozlanmagan');
    const invalid = () => new UnauthorizedException('Google tokeni yaroqsiz');
    const parts = idToken.split('.');
    if (parts.length !== 3) throw invalid();
    const [head, body, sig] = parts as [string, string, string];
    const kid = headerKid(head);
    if (!kid) throw invalid();
    const key = await this.keyFor(kid);
    if (!key) throw invalid();
    const signed = verifySignature(
      'RSA-SHA256',
      Buffer.from(head + '.' + body),
      key,
      Buffer.from(sig, 'base64url'),
    );
    if (!signed) throw invalid();
    let claims: GoogleClaims;
    try {
      claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as GoogleClaims;
    } catch {
      throw invalid();
    }
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      !claims.sub ||
      !GOOGLE_ISSUERS.includes(claims.iss ?? '') ||
      !auds.some((a) => a !== undefined && audience.includes(a)) ||
      typeof claims.exp !== 'number' ||
      claims.exp + CLOCK_SKEW_SEC < now ||
      (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_SEC > now)
    ) {
      throw invalid();
    }
    const verified = claims.email_verified === true || claims.email_verified === 'true';
    return {
      sub: claims.sub,
      email: verified && claims.email ? claims.email.toLowerCase() : null,
      name: claims.given_name ?? claims.name ?? null,
    };
  }

  /** Kalitlar Cache-Control max-age bo'yicha keshlanadi; noma'lum kid kelsa bir marta yangilanadi */
  private async keyFor(kid: string): Promise<KeyObject | undefined> {
    const now = Date.now();
    const stale = !this.keys || this.keys.expiresAt < now;
    // Noma'lum kid bilan Google'ga so'rovlar oqimi yuborilmasin — daqiqasiga ko'pi bilan bir marta
    const unknownKid = !this.keys?.byKid.has(kid) && now - this.lastFetchAt > 60_000;
    if (stale || unknownKid) {
      this.lastFetchAt = now;
      try {
        const { keys, maxAgeSec } = await this.fetchKeys();
        const byKid = new Map<string, KeyObject>();
        for (const k of keys) {
          if (!k.kid) continue;
          if (k.kty !== 'RSA') continue;
          byKid.set(k.kid, createPublicKey({ key: k, format: 'jwk' }));
        }
        this.keys = { byKid, expiresAt: now + Math.min(maxAgeSec, 86_400) * 1000 };
      } catch (err) {
        this.logger.warn('Google kalitlari olinmadi: ' + String(err));
        if (!this.keys)
          throw new ServiceUnavailableException('Google bilan vaqtincha kirib bo‘lmaydi');
      }
    }
    return this.keys?.byKid.get(kid);
  }

  /** Testlarda almashtiriladi */
  async fetchKeys(): Promise<{ keys: Jwk[]; maxAgeSec: number }> {
    const res = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = (await res.json()) as { keys?: Jwk[] };
    const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '');
    return { keys: body.keys ?? [], maxAgeSec: maxAge ? Number(maxAge[1]) : 3600 };
  }
}

function headerKid(head: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as {
      kid?: unknown;
      alg?: unknown;
    };
    return parsed.alg === 'RS256' && typeof parsed.kid === 'string' ? parsed.kid : null;
  } catch {
    return null;
  }
}
