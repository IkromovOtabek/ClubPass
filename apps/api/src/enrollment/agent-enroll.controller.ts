import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  agentEnrollSchema,
  agentEnrollStatusSchema,
  type AgentEnrollInput,
  type AgentEnrollStatusInput,
} from '@clubpass/shared';
import type { Request } from 'express';
import { clientIp } from '../common/client-ip';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { EnrollmentService } from './enrollment.service';

/**
 * Agent o'zini tanitadi (kalitsiz). Himoya: qurilma siri (faqat hash saqlanadi), token yoki
 * admin kiritadigan kod, throttle. Kalit faqat admin tasdig'idan keyin beriladi.
 */
@ApiTags('agent')
@Controller('agent/enroll')
@UseGuards(ThrottlerGuard)
export class AgentEnrollController {
  constructor(private readonly enrollment: EnrollmentService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(agentEnrollSchema)
  @ApiOkResponse({ description: 'AgentEnrollState' })
  @ApiForbiddenResponse({ description: "Token noto'g'ri, muddati o'tgan yoki klub bloklangan" })
  @ApiConflictResponse({ description: 'deviceId boshqa sir bilan band' })
  @ApiTooManyRequestsResponse({ description: "Juda ko'p urinish" })
  enroll(
    @Body(new ZodValidationPipe(agentEnrollSchema)) body: AgentEnrollInput,
    @Req() req: Request,
  ) {
    return this.enrollment.enroll(body, clientIp(req.socket.remoteAddress, req.headers));
  }

  /** Agent har 5 s so'raydi */
  @Post('status')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiZodBody(agentEnrollStatusSchema)
  @ApiOkResponse({ description: 'AgentEnrollState (agentKey — tasdiqdan keyin bir marta)' })
  @ApiNotFoundResponse({ description: "So'rov topilmadi — agent qaytadan enroll qiladi" })
  status(
    @Body(new ZodValidationPipe(agentEnrollStatusSchema)) body: AgentEnrollStatusInput,
    @Req() req: Request,
  ) {
    return this.enrollment.status(body, clientIp(req.socket.remoteAddress, req.headers));
  }
}
