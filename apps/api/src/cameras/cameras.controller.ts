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
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  cameraInputSchema,
  cameraProbeInputSchema,
  cameraUpdateSchema,
  type CameraInput,
  type CameraProbeInput,
  type CameraUpdateInput,
} from '@clubpass/shared';
import { AuditSkip } from '../audit/audit.interceptor';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { CamerasService } from './cameras.service';

const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

/**
 * Kameralar: sozlash (faqat OWNER), jonli ko'rish (OWNER/ADMIN). Ko'rish boshlanishi (`watch`)
 * audit jurnaliga yoziladi; `keepalive` yozilmaydi.
 */
@ApiTags('cameras')
@Controller('clubs/:clubId/cameras')
export class CamerasController {
  constructor(private readonly cameras: CamerasService) {}

  @Get()
  @AdminAuth(...MANAGERS)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.cameras.list(clubId);
  }

  @Post()
  @AdminAuth('OWNER')
  @ApiZodBody(cameraInputSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(cameraInputSchema)) body: CameraInput,
  ) {
    return this.cameras.create(clubId, body);
  }

  /** Saqlashdan oldin ulanishni tekshirish (yo'l bo'sh bo'lsa — brend yo'llari sinaladi). */
  @Post('probe')
  @HttpCode(HttpStatus.OK)
  @AdminAuth('OWNER')
  @ApiZodBody(cameraProbeInputSchema)
  probe(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(cameraProbeInputSchema)) body: CameraProbeInput,
  ) {
    return this.cameras.probe(clubId, body);
  }

  /** Klub tarmog'idagi ONVIF kameralarni qidirish. */
  @Post('discover')
  @HttpCode(HttpStatus.OK)
  @AdminAuth('OWNER')
  discover(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.cameras.discover(clubId);
  }

  @Put('order')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth('OWNER')
  @ApiZodBody(reorderSchema)
  async reorder(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(reorderSchema)) body: z.infer<typeof reorderSchema>,
  ) {
    await this.cameras.reorder(clubId, body.ids);
  }

  @Patch(':cameraId')
  @AdminAuth('OWNER')
  @ApiZodBody(cameraUpdateSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('cameraId', ParseUUIDPipe) cameraId: string,
    @Body(new ZodValidationPipe(cameraUpdateSchema)) body: CameraUpdateInput,
  ) {
    return this.cameras.update(clubId, cameraId, body);
  }

  @Delete(':cameraId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth('OWNER')
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('cameraId', ParseUUIDPipe) cameraId: string,
  ) {
    await this.cameras.remove(clubId, cameraId);
  }

  /** Jonli ko'rishni boshlash: relay oqimni uzatadi, javobda media server tokeni. */
  @Post(':cameraId/watch')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  watch(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('cameraId', ParseUUIDPipe) cameraId: string,
  ) {
    return this.cameras.watch(clubId, cameraId);
  }

  /** Ko'rish davom etmoqda (har 20 s): oqim ijarasi uzaytiriladi. */
  @Post(':cameraId/keepalive')
  @HttpCode(HttpStatus.OK)
  @AuditSkip()
  @AdminAuth(...MANAGERS)
  keepalive(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('cameraId', ParseUUIDPipe) cameraId: string,
  ) {
    return this.cameras.keepalive(clubId, cameraId);
  }
}
