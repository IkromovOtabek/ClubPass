import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { MeController } from './me.controller';
import { UsersService } from './users.service';

@Module({
  imports: [WalletModule],
  controllers: [MeController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
