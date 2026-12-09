import { Controller, Get, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  voiceKindSchema,
  voiceQuerySchema,
  voiceText,
  type VoiceKind,
  type VoiceQuery,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth } from '../auth/decorators';
import { ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { VoiceService } from './voice.service';

/** Admin ovozli xabarlari (o'zbekcha TTS). Faqat tayyor iboralar — ixtiyoriy matn yo'q. */
@ApiTags('voice')
@Controller('clubs/:clubId/voice')
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  status(@Param('clubId', ParseUUIDPipe) _clubId: string) {
    return { enabled: this.voice.enabled };
  }

  @Get(':kind')
  @AdminAuth(...ANY_STAFF)
  @ApiZodQuery(voiceQuerySchema)
  async speak(
    @Param('clubId', ParseUUIDPipe) _clubId: string,
    @Param('kind', new ZodValidationPipe(voiceKindSchema)) kind: VoiceKind,
    @Query(new ZodValidationPipe(voiceQuerySchema)) query: VoiceQuery,
    @Res() res: Response,
  ) {
    const audio = await this.voice.speech(voiceText(kind, query.n));
    res.set({
      'Content-Type': audio.mime,
      'Content-Length': String(audio.data.length),
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(audio.data);
  }
}
