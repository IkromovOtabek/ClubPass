import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { BigIntInterceptor } from './common/bigint.interceptor';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** main.ts va e2e testlar uchun umumiy sozlama. */
export function setupApp(app: INestApplication): void {
  // Glavniy yozuvlarni to'plab yuboradi (standart chegara 100 KB)
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  app.useGlobalInterceptors(new BigIntInterceptor());
  app.useGlobalFilters(new PrismaExceptionFilter());

  const config = new DocumentBuilder()
    .setTitle('ClubPass API')
    .setDescription("Pul maydonlari tiyinda, raqamli satr ko'rinishida.")
    .setVersion('0.1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'admin')
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'Authorization', description: 'tma <initData>' },
      'telegram',
    )
    .build();
  SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config), {
    jsonDocumentUrl: 'docs-json',
  });
}
