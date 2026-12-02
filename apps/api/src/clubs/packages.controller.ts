import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createPackageSchema,
  updatePackageSchema,
  type CreatePackageInput,
  type UpdatePackageInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ClubScopeService } from './club-scope.service';

/**
 * Vaqt paketlari ("3 soat", "Tungi 08:00 gacha"): zona bo'yicha. Ro'yxat — barcha xodimlar
 * (naqd sessiya ochishda kerak), o'zgartirish — egasi va administrator.
 */
@ApiTags('packages')
@Controller('clubs/:clubId/packages')
export class PackagesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ClubScopeService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.package.findMany({
      where: { zone: { clubId } },
      orderBy: [{ zoneId: 'asc' }, { sortOrder: 'asc' }, { price: 'asc' }],
    });
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createPackageSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createPackageSchema)) body: CreatePackageInput,
  ) {
    await this.scope.zone(clubId, body.zoneId);
    return this.prisma.package.create({ data: body });
  }

  /** Davomiylik turini almashtirishda ikkinchisi avtomatik tozalanadi. */
  @Patch(':packageId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updatePackageSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body(new ZodValidationPipe(updatePackageSchema)) body: UpdatePackageInput,
  ) {
    await this.scope.package(clubId, packageId);
    return this.prisma.package.update({
      where: { id: packageId },
      data: {
        ...body,
        ...(body.durationMin != null && { endsAtMin: null }),
        ...(body.endsAtMin != null && { durationMin: null }),
      },
    });
  }

  /** Sessiyalarda ishlatilgan paket o'chirilmaydi — nofaol qilinadi (tarix saqlanadi). */
  @Delete(':packageId')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('packageId', ParseUUIDPipe) packageId: string,
  ) {
    await this.scope.package(clubId, packageId);
    const used = await this.prisma.session.count({ where: { packageId } });
    if (used > 0) {
      await this.prisma.package.update({ where: { id: packageId }, data: { isActive: false } });
    } else {
      await this.prisma.package.delete({ where: { id: packageId } });
    }
  }
}
