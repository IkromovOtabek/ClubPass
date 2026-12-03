import { Global, Module } from '@nestjs/common';
import { GamesController, MenuController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { InventoryService } from './inventory.service';

/** O'yinlar katalogi va bar menyusi. */
@Global()
@Module({
  controllers: [GamesController, MenuController],
  providers: [CatalogService, InventoryService],
  exports: [CatalogService, InventoryService],
})
export class CatalogModule {}
