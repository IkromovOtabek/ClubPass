import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { BigIntInterceptor } from './common/bigint.interceptor';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** main.ts va e2e testlar uchun umumiy sozlama. */
export function setupApp(app: INestApplication): void {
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
