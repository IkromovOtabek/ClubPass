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
  createZoneSchema,
  updateZoneSchema,
  type CreateZoneInput,
  type UpdateZoneInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ClubScopeService } from './club-scope.service';

@ApiTags('zones')
@Controller('clubs/:clubId/zones')
export class ZonesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ClubScopeService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.zone.findMany({
      where: { clubId },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { pcs: { where: { archivedAt: null } }, tariffs: true } } },
    });
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createZoneSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createZoneSchema)) body: CreateZoneInput,
  ) {
    return this.prisma.zone.create({ data: { clubId, name: body.name } });
  }

  @Patch(':zoneId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateZoneSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
    @Body(new ZodValidationPipe(updateZoneSchema)) body: UpdateZoneInput,
  ) {
    await this.scope.zone(clubId, zoneId);
    return this.prisma.zone.update({ where: { id: zoneId }, data: { name: body.name } });
  }

  /** Zonada PC yoki tarif bo'lsa — 409. */
  @Delete(':zoneId')
  @AdminAuth(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
  ) {
    await this.scope.zone(clubId, zoneId);
    await this.prisma.zone.delete({ where: { id: zoneId } });
  }
}
