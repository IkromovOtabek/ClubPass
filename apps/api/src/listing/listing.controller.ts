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
  Put,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  MAX_CLUB_PHOTO_BYTES,
  publicClubDetailQuerySchema,
  publicClubsQuerySchema,
  updateClubListingSchema,
  type PublicClubDetailQuery,
  type PublicClubsQuery,
  type UpdateClubListingInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth } from '../auth/decorators';
import { sniffImage } from '../clubs/club-assets.controller';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { GlavniyAllowed } from '../glavniy/glavniy-allowed.decorator';
import { ListingService } from './listing.service';

interface UploadedImage {
  buffer: Buffer;
  size: number;
}

/** Admin: mobil katalogdagi klub ma'lumotlari (o'qish — barcha xodimlar, yozish — egasi). */
@ApiTags('listing')
@GlavniyAllowed()
@Controller('clubs/:clubId/listing')
export class ClubListingController {
  constructor(private readonly listing: ListingService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  get(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.listing.getForStaff(clubId);
  }

  @Put()
  @AdminAuth('OWNER')
  @ApiZodBody(updateClubListingSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(updateClubListingSchema)) body: UpdateClubListingInput,
  ) {
    return this.listing.update(clubId, body);
  }

  @Post('photos')
  @AdminAuth('OWNER')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_CLUB_PHOTO_BYTES, files: 1 } }),
  )
  addPhoto(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    const mime = sniffImage(file.buffer);
    if (!mime) throw new BadRequestException('Faqat JPG, PNG yoki WEBP rasm');
    return this.listing.addPhoto(clubId, mime, file.buffer);
  }

  @Delete('photos/:assetId')
  @AdminAuth('OWNER')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deletePhoto(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ) {
    await this.listing.deletePhoto(clubId, assetId);
  }
}

/** Ochiq katalog (mobil ilova, ro'yxatdan o'tmagan foydalanuvchi ham ko'radi). */
@ApiTags('listing')
@Controller('public/clubs')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 120, ttl: 60_000 } })
export class PublicClubsController {
  constructor(private readonly listing: ListingService) {}

  @Get()
  search(@Query(new ZodValidationPipe(publicClubsQuerySchema)) q: PublicClubsQuery) {
    return this.listing.search(q);
  }

  @Get(':clubId')
  detail(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(publicClubDetailQuerySchema)) q: PublicClubDetailQuery,
  ) {
    return this.listing.detail(
      clubId,
      q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined,
    );
  }
}
