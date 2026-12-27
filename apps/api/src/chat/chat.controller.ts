import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import { chatBodySchema, type ChatBodyInput } from '@clubpass/shared';
import {
  ANY_STAFF,
  AdminAuth,
  CurrentAdmin,
  CurrentTgUser,
  TelegramAuth,
} from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { GlavniyAllowed } from '../glavniy/glavniy-allowed.decorator';
import { ChatService } from './chat.service';
import { AuditSkip } from '../audit/audit.interceptor';

/** Mini App: klublar bilan suhbatlar */
@ApiTags('chat')
@Controller('me/chats')
@TelegramAuth()
export class MeChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  threads(@CurrentTgUser() user: User) {
    return this.chat.threadsForUser(user.id);
  }

  @Get(':clubId/messages')
  messages(@CurrentTgUser() user: User, @Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.chat.messagesForUser(user.id, clubId);
  }

  @Post(':clubId/messages')
  @ApiZodBody(chatBodySchema)
  send(
    @CurrentTgUser() user: User,
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(chatBodySchema)) body: ChatBodyInput,
  ) {
    return this.chat.sendFromUser(user.id, clubId, body.body);
  }
}

/** Admin: klub suhbatlari (barcha xodimlar javob bera oladi) */
@ApiTags('chat')
@GlavniyAllowed()
@Controller('clubs/:clubId/chats')
export class ClubChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  threads(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.chat.threadsForClub(clubId);
  }

  @Get(':threadId/messages')
  @AdminAuth(...ANY_STAFF)
  messages(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('threadId', ParseUUIDPipe) threadId: string,
  ) {
    return this.chat.messagesForStaff(clubId, threadId);
  }

  @Post(':threadId/messages')
  @AuditSkip()
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(chatBodySchema)
  reply(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('threadId', ParseUUIDPipe) threadId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(chatBodySchema)) body: ChatBodyInput,
  ) {
    return this.chat.reply(clubId, threadId, admin.userId, body.body);
  }
}
