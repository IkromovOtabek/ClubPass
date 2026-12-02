import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  sessionHistoryQuerySchema,
  startSessionSchema,
  type SessionHistoryQuery,
  type StartSessionInput,
} from '@clubpass/shared';
import { CurrentTgUser, TelegramAuth } from '../auth/decorators';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { SessionsService } from './sessions.service';

/** Mini App: QR orqali sessiya boshlash/tugatish. */
@ApiTags('sessions')
@TelegramAuth()
@Controller()
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  /** QR skanerlangach: PC, zona, narx va balans. Token iste'mol qilinmaydi. */
  @Get('sessions/qr/:token')
  preview(@CurrentTgUser() user: User, @Param('token') token: string) {
    return this.sessions.preview(user.id, token);
  }

  @Post('sessions/start')
  @ApiZodBody(startSessionSchema)
  start(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(startSessionSchema)) body: StartSessionInput,
  ) {
    return this.sessions.start(user.id, body.token, body.packageId);
  }

  @Post('sessions/:sessionId/end')
  @HttpCode(HttpStatus.OK)
  end(@CurrentTgUser() user: User, @Param('sessionId', ParseUUIDPipe) sessionId: string) {
    return this.sessions.endByUser(user.id, sessionId);
  }

  @Get('me/session')
  async active(@CurrentTgUser() user: User) {
    return { session: await this.sessions.activeForUser(user.id) };
  }

  @Get('me/sessions')
  @ApiZodQuery(sessionHistoryQuerySchema)
  history(
    @CurrentTgUser() user: User,
    @Query(new ZodValidationPipe(sessionHistoryQuerySchema)) query: SessionHistoryQuery,
  ) {
    return this.sessions.historyForUser(user.id, query.limit);
  }
}
