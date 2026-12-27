import { Module } from '@nestjs/common';
import { LICENSE_PUBLIC_KEY_PEM } from './license';
import { LicenseIssuer } from './license-issuer';
import { LocalController } from './local.controller';
import { LICENSE_PUBLIC_KEY, LocalService } from './local.service';

@Module({
  controllers: [LocalController],
  providers: [
    LocalService,
    LicenseIssuer,
    { provide: LICENSE_PUBLIC_KEY, useValue: LICENSE_PUBLIC_KEY_PEM },
  ],
  exports: [LicenseIssuer, LocalService],
})
export class LocalModule {}
