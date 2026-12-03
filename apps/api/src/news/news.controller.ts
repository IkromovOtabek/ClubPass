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
import type { User } from '@prisma/client';
import {
  createNewsSchema,
  updateNewsSchema,
  type CreateNewsInput,
  type UpdateNewsInput,
} from '@clubpass/shared';
import {
  ANY_STAFF,
  AdminAuth,
  CurrentAdmin,
  CurrentTgUser,
  MANAGERS,
  TelegramAuth,
} from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { NewsService } from './news.service';

/** Admin: klub yangiliklari (o'qish — barcha xodimlar, yozish — egasi va administrator). */
@ApiTags('news')
@Controller('clubs/:clubId/news')
export class ClubNewsController {
  constructor(private readonly news: NewsService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.news.listForClub(clubId);
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createNewsSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createNewsSchema)) body: CreateNewsInput,
  ) {
    return this.news.create(clubId, admin.userId, body);
  }

  @Patch(':newsId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateNewsSchema)
  update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('newsId', ParseUUIDPipe) newsId: string,
    @Body(new ZodValidationPipe(updateNewsSchema)) body: UpdateNewsInput,
  ) {
    return this.news.update(clubId, newsId, body);
  }

  @Delete(':newsId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth(...MANAGERS)
  remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('newsId', ParseUUIDPipe) newsId: string,
  ) {
    return this.news.remove(clubId, newsId);
  }
}

/** Mini App: mijoz o'ynagan klublar yangiliklari */
@ApiTags('news')
@Controller('me/news')
@TelegramAuth()
export class MeNewsController {
  constructor(private readonly news: NewsService) {}

  @Get()
  list(@CurrentTgUser() user: User) {
    return this.news.forUser(user.id);
  }
}
