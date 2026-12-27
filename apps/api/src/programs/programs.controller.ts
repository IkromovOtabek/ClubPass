import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createBlockedAppSchema,
  pcBrowseInputSchema,
  pcKillProcessSchema,
  reportQuerySchema,
  type CreateBlockedAppInput,
  type PcBrowseInput,
  type PcKillProcessPayload,
  type ReportQuery,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ProgramsService } from './programs.service';
import { ScreenshotService } from './screenshot.service';
import { GameScanService } from './game-scan.service';
import { AuditSkip } from '../audit/audit.interceptor';

/** Dasturlar: taqiqlanganlar, kompyuterda ishlayotganlar (jonli), yopish va statistika. */
@ApiTags('programs')
@Controller('clubs/:clubId')
export class ProgramsController {
  constructor(
    private readonly programs: ProgramsService,
    private readonly prisma: PrismaService,
    private readonly screenshots: ScreenshotService,
    private readonly gameScan: GameScanService,
  ) {}

  private async pc(clubId: string, pcId: string) {
    const pc = await this.prisma.pc.findFirst({
      where: { id: pcId, clubId, archivedAt: null },
      select: { id: true },
    });
    if (!pc) throw new NotFoundException('Kompyuter topilmadi');
    return pc;
  }

  @Get('blocked-apps')
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.programs.listBlocked(clubId);
  }

  @Post('blocked-apps')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createBlockedAppSchema)
  add(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createBlockedAppSchema)) body: CreateBlockedAppInput,
  ) {
    return this.programs.addBlocked(clubId, body.exe, body.note);
  }

  @Delete('blocked-apps/:blockedAppId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth(...MANAGERS)
  async remove(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('blockedAppId', ParseUUIDPipe) id: string,
  ) {
    await this.programs.removeBlocked(clubId, id);
  }

  /** Kompyuterda hozir ishlayotgan dasturlar (agentning oxirgi hisoboti, ≤ 3 daqiqa). */
  @Get('pcs/:pcId/apps')
  @AdminAuth(...MANAGERS)
  async live(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.pc(clubId, pcId);
    return this.programs.live(pcId);
  }

  @Post('pcs/:pcId/kill-process')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(pcKillProcessSchema)
  async kill(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(pcKillProcessSchema)) body: PcKillProcessPayload,
  ) {
    await this.pc(clubId, pcId);
    return this.programs.killProcess(pcId, body.exe);
  }

  /** Kompyuter ekrani rasmi (saqlanmaydi; so'rov audit'ga yoziladi). */
  @Post('pcs/:pcId/screenshot')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  async screenshot(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.pc(clubId, pcId);
    return this.screenshots.take(pcId);
  }

  /** Kompyuterga o'rnatilgan o'yinlar ro'yxati (Steam/Epic/Riot; saqlanmaydi, so'rov audit'ga yoziladi). */
  @Post('pcs/:pcId/scan-games')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  async scanGames(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
  ) {
    await this.pc(clubId, pcId);
    return { games: await this.gameScan.scan(pcId) };
  }

  @Post('pcs/:pcId/files')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @AuditSkip()
  @ApiZodBody(pcBrowseInputSchema)
  async files(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(pcBrowseInputSchema)) body: PcBrowseInput,
  ) {
    await this.pc(clubId, pcId);
    return this.gameScan.browse(pcId, body.path?.trim() || null);
  }

  /** Eng ko'p o'ynalgan dasturlar (sessiya vaqtida, daqiqa). */
  @Get('reports/apps')
  @AdminAuth(...MANAGERS)
  @ApiZodQuery(reportQuerySchema)
  top(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ) {
    return this.programs.top(clubId, query.from, query.to);
  }
}
