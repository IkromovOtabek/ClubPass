import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiGoneResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { agentPairSchema, type AgentPairInput } from '@clubpass/shared';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { AgentPairingService } from './agent-pairing.service';

/** Agent o'rnatilganda chaqiriladi (autentifikatsiyasiz — kod o'zi bir martalik sir). */
@ApiTags('agent')
@Controller('agent')
export class AgentPairingController {
  constructor(private readonly pairing: AgentPairingService) {}

  @Post('pair')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(agentPairSchema)
  @ApiOkResponse({ description: '{ pcId, pcNumber, clubName, agentKey }' })
  @ApiGoneResponse({ description: "Kod noto'g'ri yoki muddati o'tgan" })
  @ApiTooManyRequestsResponse({ description: "Juda ko'p urinish" })
  pair(@Body(new ZodValidationPipe(agentPairSchema)) body: AgentPairInput) {
    return this.pairing.pair(body.code, body.hostname);
  }
}
