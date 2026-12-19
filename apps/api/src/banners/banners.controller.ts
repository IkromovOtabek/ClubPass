import {
  BadRequestException,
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  MAX_BANNER_VIDEO_BYTES,
  bannerSettingsSchema,
  createBannerSchema,
  reorderBannersSchema,
  updateBannerSchema,
  type BannerSettingsInput,
  type CreateBannerInput,
  type ReorderBannersInput,
  type UpdateBannerInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { MAX_BACKGROUND_BYTES, sniffImage, sniffMp4 } from '../clubs/club-assets.controller';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { BannersService } from './banners.service';

/** Admin: kompyuter ekrani bannerlari (o'qish — barcha xodimlar, yozish — egasi va administrator). */
@ApiTags('banners')
@Controller('clubs/:clubId/banners')
export class BannersController {
  constructor(private readonly banners: BannersService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.banners.list(clubId);
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createBannerSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createBannerSchema)) body: CreateBannerInput,
  ) {
    return this.banners.create(clubId, body);
  }

  // `:bannerId` dan oldin — aks holda "settings"/"order" UUID sifatida tekshiriladi
  @Put('settings')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(bannerSettingsSchema)
  settings(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(bannerSettingsSchema)) body: BannerSettingsInput,
  ) {
    return this.banners.settings(clubId, body);
  }

  @Put('order')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(reorderBannersSchema)
  reorder(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(reorderBannersSchema)) body: ReorderBannersInput,
  ) {
    return this.banners.reorder(clubId, body);
  }

  @Patch(':bannerId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateBannerSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('bannerId', ParseUUIDPipe) bannerId: string,
    @Body(new ZodValidationPipe(updateBannerSchema)) body: UpdateBannerInput,
  ) {
    return this.banners.update(clubId, bannerId, body);
  }

  @Delete(':bannerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth(...MANAGERS)
  remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('bannerId', ParseUUIDPipe) bannerId: string,
  ) {
    return this.banners.remove(clubId, bannerId);
  }

  /** Banner rasmini kompyuterdan yuklash (JPG/PNG/WEBP, 5 MB) → `asset:<id>` */
  @Post(':bannerId/image')
  @AdminAuth(...MANAGERS)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_BACKGROUND_BYTES, files: 1 } }),
  )
  async uploadImage(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('bannerId', ParseUUIDPipe) bannerId: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    const mime = sniffImage(file.buffer);
    if (!mime) throw new BadRequestException('Faqat JPG, PNG yoki WEBP rasm');
    return this.banners.setImage(clubId, bannerId, file.buffer, mime);
  }

  /** Banner videosi (MP4, 15 MB) → `videoUrl: asset:<id>`; agentda ovozsiz, takrorlanib o'ynaydi */
  @Post(':bannerId/video')
  @AdminAuth(...MANAGERS)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_BANNER_VIDEO_BYTES, files: 1 } }),
  )
  async uploadVideo(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('bannerId', ParseUUIDPipe) bannerId: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    if (!sniffMp4(file.buffer)) throw new BadRequestException('Faqat MP4 video');
    return this.banners.setVideo(clubId, bannerId, file.buffer);
  }
}
