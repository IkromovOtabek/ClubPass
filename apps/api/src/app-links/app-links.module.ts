import { Module } from '@nestjs/common';
import { AppLinksController } from './app-links.controller';
import { SpeedtestController } from './speedtest.controller';

@Module({ controllers: [AppLinksController, SpeedtestController] })
export class AppLinksModule {}
