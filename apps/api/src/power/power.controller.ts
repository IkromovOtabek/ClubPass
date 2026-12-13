import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  putPowerIntegrationSchema,
  setPcPlugSchema,
  type PutPowerIntegrationInput,
  type SetPcPlugInput,
} from '@clubpass/shared';
import { AdminAuth, MANAGERS } from '../auth/decorators';
import { ClubScopeService } from '../clubs/club-scope.service';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { SmartPlugService } from './smart-plug.service';

/** Aqlli rozetkalar: klub hisobi (Tuya Cloud) va rozetkani kompyuterga bog'lash */
@ApiTags('power')
@Controller('clubs/:clubId')
export class PowerController {
  constructor(
    private readonly plugs: SmartPlugService,
    private readonly scope: ClubScopeService,
  ) {}

  @Get('power-integration')
  @AdminAuth(...MANAGERS)
  get(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.plugs.get(clubId);
  }

  @Put('power-integration')
  @AdminAuth('OWNER')
  @ApiZodBody(putPowerIntegrationSchema)
  save(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(putPowerIntegrationSchema)) body: PutPowerIntegrationInput,
  ) {
    return this.plugs.save(clubId, body);
  }

  @Delete('power-integration')
  @HttpCode(HttpStatus.NO_CONTENT)
  @AdminAuth('OWNER')
  remove(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.plugs.remove(clubId);
  }

  @Get('power-integration/devices')
  @AdminAuth('OWNER')
  devices(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.plugs.devices(clubId);
  }

  @Put('pcs/:pcId/plug')
  @AdminAuth('OWNER')
  @ApiZodBody(setPcPlugSchema)
  async setPlug(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @Body(new ZodValidationPipe(setPcPlugSchema)) body: SetPcPlugInput,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.plugs.setPlug(clubId, pcId, body);
  }
}
