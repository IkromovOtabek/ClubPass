import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { auditQuerySchema, type AuditQuery } from '@clubpass/shared';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';

/** Xodim amallari jurnali: ko'rish (OWNER/ADMIN) va hash-zanjirni tekshirish (OWNER). */
@ApiTags('audit')
@Controller('clubs/:clubId/audit')
export class AuditController {
  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @AdminAuth(...MANAGERS)
  @ApiZodQuery(auditQuerySchema)
  async list(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(auditQuerySchema)) query: AuditQuery,
  ) {
    const club = await this.prisma.club.findUniqueOrThrow({
      where: { id: clubId },
      select: { timezone: true },
    });
    return this.audit.list(clubId, query, club.timezone);
  }

  @Get('verify')
  @AdminAuth('OWNER')
  verify(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.audit.verify(clubId);
  }
}
