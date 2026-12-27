import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppLinksModule } from './app-links/app-links.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { CashModule } from './cash/cash.module';
import { CatalogModule } from './catalog/catalog.module';
import { ClubsModule } from './clubs/clubs.module';
import { EnrollmentModule } from './enrollment/enrollment.module';
import { ListingModule } from './listing/listing.module';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { ChatModule } from './chat/chat.module';
import { NewsModule } from './news/news.module';
import { BannersModule } from './banners/banners.module';
import { PlatformModule } from './platform/platform.module';
import { validateEnv } from './config/env';
import { clientIp } from './common/client-ip';
import type { Request } from 'express';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { NotificationsModule } from './notifications/notifications.service';
import { OrdersModule } from './orders/orders.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReportsModule } from './reports/reports.module';
import { SessionsModule } from './sessions/sessions.module';
import { UsersModule } from './users/users.module';
import { GlavniyModule } from './glavniy/glavniy.module';
import { LocalModule } from './local/local.module';
import { VoiceModule } from './voice/voice.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    // Global emas: ThrottlerGuard faqat auth/to'lov endpointlariga qo'yiladi
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 60 }],
      getTracker: (request) => {
        const { socket, headers } = request as Request;
        return clientIp(socket.remoteAddress, headers) ?? 'unknown';
      },
    }),
    PrismaModule,
    InfraModule,
    AuditModule,
    NotificationsModule,
    LoyaltyModule,
    NewsModule,
    BannersModule,
    ChatModule,
    HealthModule,
    AuthModule,
    UsersModule,
    WalletModule,
    SessionsModule,
    BillingModule,
    CashModule,
    CatalogModule,
    OrdersModule,
    ReportsModule,
    PaymentsModule,
    ClubsModule,
    EnrollmentModule,
    PlatformModule,
    AppLinksModule,
    ListingModule,
    VoiceModule,
    LocalModule,
    GlavniyModule,
  ],
})
export class AppModule {}
