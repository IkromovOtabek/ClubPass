import { Global, Module } from '@nestjs/common';
import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

/** Kassa smenasi (naqd sessiyalar, naqd buyurtmalar, kassir to'ldirishlari shu yerga bog'lanadi). */
@Global()
@Module({
  controllers: [ShiftsController],
  providers: [ShiftsService],
  exports: [ShiftsService],
})
export class CashModule {}
