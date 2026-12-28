import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClubStatus } from '@prisma/client';
import type { LicensePayload, LicenseState, LocalServerStatus } from '@clubpass/shared';
import type { Env } from '../config/env';
import { ClockService } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { readLicense } from './license';

export const LICENSE_PUBLIC_KEY = Symbol('LICENSE_PUBLIC_KEY');

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;

interface LocalState {
  serverId: string;
  licenseKey: string | null;
  /** Server ko'rgan eng oxirgi vaqt — soatni orqaga surib muddatni cho'zishga qarshi */
  lastSeenAt: string;
}

/** O'qish oson, adashtiradigan belgilarsiz: `K7QM-2RXD-9HTA` */
function newServerId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars = [...randomBytes(12)].map((b) => alphabet[b % alphabet.length]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

/**
 * Internetsiz klub serveri. Litsenziya natijasi `Club.status`ga yoziladi, shuning uchun bloklash
 * bulutdagi bilan bir xil yo'ldan o'tadi (panel, agent ulanishi, yangi sessiyalar, billing).
 */
@Injectable()
export class LocalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LocalService.name);
  private state: LocalState | null = null;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    @Inject(LICENSE_PUBLIC_KEY) private readonly publicKey: string,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.offline) return;
    this.state = await this.load();
    await this.refresh();
    this.timer = setInterval(() => {
      void this.refresh().catch((e) => this.logger.error('Litsenziya tekshirilmadi: ' + String(e)));
    }, CHECK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async status(): Promise<LocalServerStatus> {
    if (!this.state) {
      return {
        offline: false,
        agentUrl: null,
        cloudLinked: false,
        serverId: null,
        clubName: null,
        computerName: null,
        license: null,
      };
    }
    const { state, payload } = this.license();
    const cloud = await this.prisma.cloudLink.findUnique({
      where: { id: 1 },
      select: { revokedAt: true },
    });
    const club = await this.prisma.club.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { name: true },
    });
    return {
      offline: true,
      agentUrl: this.config.get('LOCAL_SERVER_URL', { infer: true }) ?? null,
      cloudLinked: cloud !== null && cloud.revokedAt === null,
      serverId: this.state.serverId,
      clubName: club?.name ?? null,
      computerName: hostname(),
      license: { state, club: payload?.club ?? null, expiresAt: payload?.expiresAt ?? null },
    };
  }

  async install(key: string): Promise<LocalServerStatus> {
    if (!this.state) throw new NotFoundException('Bu server lokal rejimda emas');
    const payload = readLicense(key, this.publicKey);
    if (!payload) throw new BadRequestException("Litsenziya kaliti noto'g'ri");
    if (payload.serverId !== this.state.serverId) {
      throw new BadRequestException('Bu kalit boshqa server uchun berilgan');
    }
    const now = this.clock.now().getTime();
    if (now < Date.parse(payload.issuedAt) - DAY_MS) {
      throw new BadRequestException("Server soati noto'g'ri: avval sana va vaqtni to'g'rilang");
    }
    if (now >= Date.parse(payload.expiresAt)) {
      throw new BadRequestException('Bu kalitning muddati tugagan');
    }
    // Soat bir marta oldinga ketib qolgan bo'lsa, yangi kalit hisobni hozirgi vaqtdan boshlaydi
    await this.save({
      ...this.state,
      licenseKey: key.replace(/\s+/g, ''),
      lastSeenAt: new Date(now).toISOString(),
    });
    await this.refresh();
    return this.status();
  }

  /** Litsenziyani qayta tekshiradi va klublar holatini moslaydi. */
  async refresh(): Promise<void> {
    if (!this.state) return;
    const now = this.clock.now();
    if (now.getTime() > Date.parse(this.state.lastSeenAt)) {
      await this.save({ ...this.state, lastSeenAt: now.toISOString() });
    }
    const { state } = this.license();
    if (state === 'VALID') {
      await this.prisma.club.updateMany({
        where: { status: { not: ClubStatus.ACTIVE } },
        data: { status: ClubStatus.ACTIVE, trialEndsAt: null },
      });
      return;
    }
    // Kalit kiritilmagan: sinov o'z muddatida tugaydi. Qolgan holatlarda hammasi bloklanadi.
    const { count } = await this.prisma.club.updateMany({
      where: { status: state === 'NONE' ? ClubStatus.ACTIVE : { not: ClubStatus.SUSPENDED } },
      data: { status: ClubStatus.SUSPENDED },
    });
    if (count > 0) this.logger.warn(`Litsenziya holati ${state}: ${count} ta klub to'xtatildi`);
  }

  private get offline(): boolean {
    return this.config.get('OFFLINE_MODE', { infer: true });
  }

  private license(): { state: LicenseState; payload: LicensePayload | null } {
    const s = this.state!;
    const now = this.clock.now().getTime();
    const payload = s.licenseKey ? readLicense(s.licenseKey, this.publicKey) : null;
    if (now < Date.parse(s.lastSeenAt) - DAY_MS) return { state: 'CLOCK', payload };
    if (!payload || payload.serverId !== s.serverId) return { state: 'NONE', payload: null };
    return { state: now >= Date.parse(payload.expiresAt) ? 'EXPIRED' : 'VALID', payload };
  }

  private get file(): string {
    return path.resolve(this.config.get('LOCAL_DATA_DIR', { infer: true }), 'local-server.json');
  }

  private async load(): Promise<LocalState> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      const fresh: LocalState = {
        serverId: newServerId(),
        licenseKey: null,
        lastSeenAt: this.clock.now().toISOString(),
      };
      await this.save(fresh);
      return fresh;
    }
    return JSON.parse(raw) as LocalState;
  }

  /** Avval vaqtinchalik faylga: tok o'chib qolsa ham fayl yarim yozilgan bo'lmaydi. */
  private async save(state: LocalState): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    await writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600, flush: true });
    await rename(tmp, this.file);
    this.state = state;
  }
}
