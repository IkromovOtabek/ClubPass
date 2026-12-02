import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ServerToAgentEvent,
  backgroundAssetId,
  updateClubSchema,
  type UpdateClubInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { hashAgentPin, parseAgentPin } from './agent-pin';

const clubSelect = {
  id: true,
  name: true,
  address: true,
  timezone: true,
  commissionBps: true,
  agentPinHash: true,
  pcBackground: true,
  createdAt: true,
} as const;

/** PIN hash'i javobga chiqmaydi — faqat o'rnatilganmi. */
function toClubDto<T extends { agentPinHash: string | null }>({ agentPinHash, ...rest }: T) {
  return { ...rest, hasAgentPin: agentPinHash !== null };
}

@ApiTags('clubs')
@Controller('clubs')
export class ClubsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Xodim ishlaydigan klublar va undagi roli. */
  @Get()
  @AdminAuth()
  async mine(@CurrentAdmin() admin: AdminPrincipal) {
    const staff = await this.prisma.staff.findMany({
      where: { userId: admin.userId },
      select: { role: true, club: { select: clubSelect } },
      orderBy: { createdAt: 'asc' },
    });
    return staff.map((s) => ({ ...toClubDto(s.club), role: s.role }));
  }

  @Get(':clubId')
  @AdminAuth(...ANY_STAFF)
  async get(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return toClubDto(
      await this.prisma.club.findUniqueOrThrow({ where: { id: clubId }, select: clubSelect }),
    );
  }

  /**
   * Komissiya (commissionBps) bu yerda o'zgarmaydi — u ClubPass bilan shartnoma bo'yicha.
   * `agentPin` yoki `pcBackground` o'zgarsa, ulangan agentlarga darhol `agent.config` yuboriladi.
   */
  @Patch(':clubId')
  @AdminAuth('OWNER')
  @ApiZodBody(updateClubSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(updateClubSchema)) body: UpdateClubInput,
  ) {
    const { agentPin, ...rest } = body;
    const data = {
      ...rest,
      ...(agentPin !== undefined && { agentPinHash: agentPin ? hashAgentPin(agentPin) : null }),
    };
    // Yuklangan fon (asset:<id>) faqat shu klubniki bo'lishi mumkin
    const assetId = backgroundAssetId(body.pcBackground);
    if (assetId) {
      const own = await this.prisma.clubAsset.count({ where: { id: assetId, clubId } });
      if (!own) throw new BadRequestException('Fon fayli topilmadi');
    }
    const club = await this.prisma.club.update({ where: { id: clubId }, data, select: clubSelect });
    // Boshqa fonga o'tilsa — keraksiz yuklangan fayllar o'chiriladi
    if (body.pcBackground !== undefined) {
      await this.prisma.clubAsset.deleteMany({
        where: { clubId, ...(assetId && { id: { not: assetId } }) },
      });
    }
    if (agentPin !== undefined || body.pcBackground !== undefined) {
      this.realtime.toClubAgents(clubId, ServerToAgentEvent.Config, {
        adminPin: parseAgentPin(club.agentPinHash),
        background: club.pcBackground,
      });
    }
    return toClubDto(club);
  }
}
