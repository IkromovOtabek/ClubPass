import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Ichki obyekt (zona, tarif, PC) haqiqatan shu klubga tegishli ekanini tekshiradi. */
@Injectable()
export class ClubScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async zone(clubId: string, zoneId: string) {
    const zone = await this.prisma.zone.findFirst({ where: { id: zoneId, clubId } });
    if (!zone) throw new NotFoundException('Zona topilmadi');
    return zone;
  }

  async tariff(clubId: string, tariffId: string) {
    const tariff = await this.prisma.tariff.findFirst({
      where: { id: tariffId, zone: { clubId } },
    });
    if (!tariff) throw new NotFoundException('Tarif topilmadi');
    return tariff;
  }

  async package(clubId: string, packageId: string) {
    const pkg = await this.prisma.package.findFirst({
      where: { id: packageId, zone: { clubId } },
    });
    if (!pkg) throw new NotFoundException('Paket topilmadi');
    return pkg;
  }

  async pc(clubId: string, pcId: string) {
    const pc = await this.prisma.pc.findFirst({ where: { id: pcId, clubId, archivedAt: null } });
    if (!pc) throw new NotFoundException('Kompyuter topilmadi');
    return pc;
  }
}
