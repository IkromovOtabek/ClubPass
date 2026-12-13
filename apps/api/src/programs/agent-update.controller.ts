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
import { agentUpdateRequestSchema, type AgentUpdateRequest } from '@clubpass/shared';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { AgentUpdateService } from './agent-update.service';

/** Kompyuterlardagi agent versiyasi va masofadan yangilash */
@ApiTags('agent-update')
@Controller('clubs/:clubId/agent-update')
export class AgentUpdateController {
  constructor(private readonly updates: AgentUpdateService) {}

  @Get()
  @AdminAuth(...MANAGERS)
  overview(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.updates.overview(clubId);
  }

  /** Faqat egasi: kompyuterlarda dastur almashtiriladi */
  @Post()
  @HttpCode(HttpStatus.OK)
  @AdminAuth('OWNER')
  @ApiZodBody(agentUpdateRequestSchema)
  start(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(agentUpdateRequestSchema)) body: AgentUpdateRequest,
  ) {
    return this.updates.start(clubId, body.pcIds);
  }
}
