import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { JwtSignOptions } from '@nestjs/jwt';
import type { Env } from '../config/env';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AdminPrefsController } from './admin-prefs.controller';
import { AdminSecurityController } from './admin-security.controller';
import { AuthService } from './auth.service';
import { AdminTokensService } from './admin-tokens.service';
import { LoginLockService } from './login-lock.service';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { ClubRolesGuard } from './guards/club-roles.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';
import { TelegramAuthGuard } from './guards/telegram-auth.guard';

@Global()
@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: {
          expiresIn: config.get('JWT_EXPIRES_IN', { infer: true }) as JwtSignOptions['expiresIn'],
        },
      }),
    }),
  ],
  controllers: [AuthController, AdminPrefsController, AdminSecurityController],
  providers: [
    AuthService,
    AdminTokensService,
    LoginLockService,
    AdminJwtGuard,
    ClubRolesGuard,
    SuperAdminGuard,
    TelegramAuthGuard,
  ],
  exports: [
    JwtModule,
    AdminTokensService,
    LoginLockService,
    AdminJwtGuard,
    ClubRolesGuard,
    SuperAdminGuard,
    TelegramAuthGuard,
    UsersModule,
  ],
})
export class AuthModule {}
