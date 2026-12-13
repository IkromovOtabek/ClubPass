import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PowerIntegration } from '@prisma/client';
import {
  POWER_CYCLE_LOCK_SEC,
  POWER_CYCLE_OFF_SEC,
  type PowerIntegrationView,
  type PowerProvider,
  type PutPowerIntegrationInput,
  type SetPcPlugInput,
  type SmartPlugDevice,
  type TuyaRegion,
} from '@clubpass/shared';
import type Redis from 'ioredis';
import { decryptSecret, encryptSecret } from '../auth/totp';
import type { Env } from '../config/env';
import { REDIS } from '../infra/infra.module';
import { PrismaService } from '../prisma/prisma.service';
import { TuyaClient, TuyaError, type TuyaCredentials } from './tuya.client';

export const TUYA_CLIENT = Symbol('TUYA_CLIENT');

const secretKey = (jwtSecret: string) => 'power:' + jwtSecret;
const cycleKey = (pcId: string) => 'power:cycle:' + pcId;

/**
 * Aqlli rozetkalar (Tuya Cloud): klub hisobi, rozetkani PC'ga bog'lash va PC'ni yoqish —
 * rozetkani o'chirib, POWER_CYCLE_OFF_SEC dan keyin qayta yoqish (BIOS "tok kelsa yoqil").
 */
@Injectable()
export class SmartPlugService {
  private readonly logger = new Logger(SmartPlugService.name);
  /** Testlarda 0 qilinadi */
  offDelayMs = POWER_CYCLE_OFF_SEC * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(TUYA_CLIENT) private readonly tuya: TuyaClient,
  ) {}

  private get key(): string {
    return secretKey(this.config.get('JWT_SECRET', { infer: true }));
  }

  view(i: PowerIntegration | null): PowerIntegrationView | null {
    if (!i) return null;
    return {
      provider: i.provider as PowerProvider,
      region: i.region as TuyaRegion,
      clientId: i.clientId,
      hasSecret: !!i.secretEnc,
    };
  }

  async get(clubId: string) {
    return this.view(await this.prisma.powerIntegration.findUnique({ where: { clubId } }));
  }

  /** Saqlashdan oldin Tuya'dan token olib, kalitlarni tekshiradi. */
  async save(clubId: string, body: PutPowerIntegrationInput): Promise<PowerIntegrationView> {
    const existing = await this.prisma.powerIntegration.findUnique({ where: { clubId } });
    let secret = body.clientSecret;
    if (!secret) {
      if (!existing || existing.clientId !== body.clientId) {
        throw new BadRequestException('Access Secret kiritilmagan');
      }
      secret = this.decrypt(existing.secretEnc);
    }
    await this.wrap(() =>
      this.tuya.verify({ region: body.region, clientId: body.clientId, secret }),
    );
    const data = {
      provider: body.provider,
      region: body.region,
      clientId: body.clientId,
      secretEnc: encryptSecret(secret, this.key),
    };
    const saved = await this.prisma.powerIntegration.upsert({
      where: { clubId },
      create: { clubId, ...data },
      update: data,
    });
    return this.view(saved)!;
  }

  async remove(clubId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.pc.updateMany({
        where: { clubId, plugDeviceId: { not: null } },
        data: { plugDeviceId: null, plugSwitch: null },
      }),
      this.prisma.powerIntegration.deleteMany({ where: { clubId } }),
    ]);
  }

  async devices(clubId: string): Promise<SmartPlugDevice[]> {
    const creds = await this.credentials(clubId);
    const [devices, pcs] = await Promise.all([
      this.wrap(() => this.tuya.listDevices(creds)),
      this.prisma.pc.findMany({
        where: { clubId, plugDeviceId: { not: null } },
        select: { id: true, plugDeviceId: true },
      }),
    ]);
    const byDevice = new Map(pcs.map((p) => [p.plugDeviceId!, p.id]));
    return Promise.all(
      devices.map(async (d) => ({
        id: d.id,
        name: d.name,
        online: d.online,
        switchCodes: await this.tuya.switchCodes(creds, d.id).catch(() => [] as string[]),
        pcId: byDevice.get(d.id) ?? null,
      })),
    );
  }

  /** Rozetkani PC'ga bog'lash (yoki uzish). Bitta rozetka — bitta PC (DB unique). */
  async setPlug(clubId: string, pcId: string, body: SetPcPlugInput) {
    if (body.deviceId) await this.credentials(clubId);
    const taken = body.deviceId
      ? await this.prisma.pc.findFirst({
          where: { clubId, plugDeviceId: body.deviceId, id: { not: pcId } },
          select: { number: true },
        })
      : null;
    if (taken) throw new ConflictException(`Bu rozetka PC #${taken.number}ga bog'langan`);
    return this.prisma.pc.update({
      where: { id: pcId },
      data: {
        plugDeviceId: body.deviceId,
        plugSwitch: body.deviceId ? (body.switchCode ?? 'switch_1') : null,
      },
      select: { id: true, plugDeviceId: true, plugSwitch: true },
    });
  }

  /** PC'ga rozetka bog'langan va klub hisobi bormi (yoqish usulini tanlash uchun). */
  async canCycle(pcId: string): Promise<boolean> {
    const pc = await this.prisma.pc.findUnique({
      where: { id: pcId },
      select: {
        plugDeviceId: true,
        club: { select: { powerIntegration: { select: { id: true } } } },
      },
    });
    return !!pc?.plugDeviceId && !!pc.club.powerIntegration;
  }

  /**
   * Rozetkani o'chiradi va POWER_CYCLE_OFF_SEC dan keyin yoqadi. O'chirish kutiladi (xato —
   * foydalanuvchiga), qayta yoqish fonda. Bir PC'ga minutiga bir marta.
   */
  async powerCycle(pcId: string): Promise<{ done: Promise<void> }> {
    const pc = await this.prisma.pc.findUniqueOrThrow({
      where: { id: pcId },
      select: { clubId: true, number: true, plugDeviceId: true, plugSwitch: true },
    });
    if (!pc.plugDeviceId) throw new ConflictException("Kompyuterga aqlli rozetka bog'lanmagan");
    const creds = await this.credentials(pc.clubId);
    const locked = await this.redis.set(cycleKey(pcId), '1', 'EX', POWER_CYCLE_LOCK_SEC, 'NX');
    if (!locked) throw new ConflictException('Kompyuter yoqilmoqda — biroz kuting');
    const device = pc.plugDeviceId;
    const code = pc.plugSwitch ?? 'switch_1';
    try {
      await this.wrap(() => this.tuya.setSwitch(creds, device, code, false));
    } catch (err) {
      await this.redis.del(cycleKey(pcId));
      throw err;
    }
    const done = new Promise<void>((r) => setTimeout(r, this.offDelayMs))
      .then(() => this.tuya.setSwitch(creds, device, code, true))
      .catch((err: unknown) => {
        // Rozetka o'chiq qolishi mumkin — log; admin qayta bosadi (lock 60 s)
        this.logger.error(`PC #${pc.number}: rozetka qayta yoqilmadi: ${(err as Error).message}`);
      });
    return { done };
  }

  private async credentials(clubId: string): Promise<TuyaCredentials> {
    const i = await this.prisma.powerIntegration.findUnique({ where: { clubId } });
    if (!i) throw new NotFoundException('Aqlli rozetka hisobi ulanmagan');
    return {
      region: i.region as TuyaRegion,
      clientId: i.clientId,
      secret: this.decrypt(i.secretEnc),
    };
  }

  private decrypt(enc: string): string {
    try {
      return decryptSecret(enc, this.key);
    } catch {
      throw new ConflictException(
        'Rozetka hisobi kalitini qayta kiriting (server kaliti almashgan)',
      );
    }
  }

  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TuyaError) throw new BadGatewayException('Tuya: ' + err.message);
      throw err;
    }
  }
}
