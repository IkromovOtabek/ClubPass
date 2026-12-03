import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createAccessCodeSchema, type CreateAccessCodeInput } from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { AccessCodesService } from './access-codes.service';

/** Kassir: Telegram'siz mijoz uchun bir martalik kirish kodi. */
@ApiTags('access-codes')
@Controller('clubs/:clubId/access-codes')
export class AccessCodesController {
  constructor(private readonly codes: AccessCodesService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.codes.active(clubId);
  }

  @Post()
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(createAccessCodeSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createAccessCodeSchema)) body: CreateAccessCodeInput,
  ) {
    return this.codes.create(clubId, admin.userId, body);
  }

  @Post(':codeId/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth(...ANY_STAFF)
  cancel(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('codeId', ParseUUIDPipe) codeId: string,
  ) {
    return this.codes.cancel(clubId, codeId);
  }
}
