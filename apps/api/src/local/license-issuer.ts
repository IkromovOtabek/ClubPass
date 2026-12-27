import { readFileSync } from 'node:fs';
import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LicensePayload } from '@clubpass/shared';
import type { Env } from '../config/env';
import { readLicense, signLicense } from './license';
import { LICENSE_PUBLIC_KEY } from './local.service';

/** Bulut (super admin): oflayn klublar uchun kalit imzolaydi. Lokal serverda yopiq kalit yo'q. */
@Injectable()
export class LicenseIssuer {
  constructor(
    private readonly config: ConfigService<Env, true>,
    @Inject(LICENSE_PUBLIC_KEY) private readonly publicKey: string,
  ) {}

  private get keyFile(): string | undefined {
    return this.config.get('LICENSE_PRIVATE_KEY_FILE', { infer: true });
  }

  get enabled(): boolean {
    return !!this.keyFile;
  }

  issue(payload: LicensePayload): string {
    const key = signLicense(payload, readFileSync(this.keyFile!, 'utf8'));
    // Kalit jufti almashib qolsa, klub serveri qabul qilmaydigan kalit berilmasin
    if (!readLicense(key, this.publicKey)) {
      throw new InternalServerErrorException('Litsenziya kalitlari bir-biriga mos emas');
    }
    return key;
  }
}
