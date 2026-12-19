import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { ASSET_BACKGROUND_PREFIX, ServerToAgentEvent } from '@clubpass/shared';
import type { Response } from 'express';
import { AdminAuth } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { parseAgentPin } from './agent-pin';

/** Fon rasmi chegarasi */
export const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024;

interface UploadedImage {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

/** Fayl turi mazmunidan (magic bytes) aniqlanadi — brauzer yuborgan mimetype'ga ishonilmaydi */
export function sniffImage(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** MP4 (ISO BMFF): 4-baytdan `ftyp` qutisi */
export function sniffMp4(buf: Buffer): boolean {
  return buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp';
}

/**
 * Kompyuter ekrani fonini fayl sifatida yuklash (faqat egasi) va ochiq o'qish.
 * Yangi rasm yuklanganda klubning oldingi fayllari o'chiriladi, agentlarga agent.config boradi.
 */
@ApiTags('clubs')
@Controller()
export class ClubAssetsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  @Post('clubs/:clubId/background')
  @AdminAuth('OWNER')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_BACKGROUND_BYTES, files: 1 } }),
  )
  async uploadBackground(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    const mime = sniffImage(file.buffer);
    if (!mime) throw new BadRequestException('Faqat JPG, PNG yoki WEBP rasm');

    const club = await this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'BACKGROUND',
          mime,
          size: file.size,
          data: new Uint8Array(file.buffer),
        },
        select: { id: true },
      });
      // Faqat eski fonlarni o'chiramiz — o'yin rasmlari (GAME_ICON) saqlanadi
      await tx.clubAsset.deleteMany({
        where: { clubId, kind: 'BACKGROUND', id: { not: asset.id } },
      });
      return tx.club.update({
        where: { id: clubId },
        data: { pcBackground: ASSET_BACKGROUND_PREFIX + asset.id },
        select: { pcBackground: true, pcTheme: true, pcThemeOptions: true, agentPinHash: true },
      });
    });
    this.realtime.toClubAgents(clubId, ServerToAgentEvent.Config, {
      adminPin: parseAgentPin(club.agentPinHash),
      background: club.pcBackground,
      theme: club.pcTheme,
      themeOptions: club.pcThemeOptions,
    });
    return { pcBackground: club.pcBackground };
  }

  /** Ochiq: agent va panel fonni shu yerdan oladi. Har yuklashda yangi id — abadiy keshlanadi. */
  @Get('assets/:assetId')
  async asset(
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Headers('range') range: string | undefined,
    @Res() res: Response,
  ) {
    const asset = await this.prisma.clubAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new NotFoundException('Fayl topilmadi');
    const data = Buffer.from(asset.data);
    res.set({
      'Content-Type': asset.mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    // Video pleyerlar (brauzer, Windows Media) qismlab so'raydi: `bytes=start-[end]`
    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
    if (m && (m[1] || m[2])) {
      const size = data.length;
      let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (!m[1]) end = size - 1;
      if (start >= size || start > end) {
        res.status(416).set('Content-Range', `bytes */${size}`).end();
        return;
      }
      start = Math.max(0, start);
      res
        .status(206)
        .set({
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Content-Length': String(end - start + 1),
        })
        .end(data.subarray(start, end + 1));
      return;
    }
    res.set('Content-Length', String(data.length));
    res.end(data);
  }
}
