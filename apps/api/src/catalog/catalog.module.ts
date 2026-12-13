import { Global, Module } from '@nestjs/common';
import { GamesController, MenuController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { GameIconService } from './game-icon.service';
import { InventoryService } from './inventory.service';

/** O'yinlar katalogi va bar menyusi. */
@Global()
@Module({
  controllers: [GamesController, MenuController],
  providers: [CatalogService, InventoryService, GameIconService],
  exports: [CatalogService, InventoryService, GameIconService],
})
export class CatalogModule {}
