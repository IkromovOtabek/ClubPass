import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import type { Env } from './config/env';
import { setupApp } from './setup-app';

// Fondagi taymer yoki hodisa ichidagi kutilmagan rad etish (masalan, Postgres bir zumga uzilgan)
// butun API'ni yiqitmasin — faqat jurnalga yoziladi.
process.on('unhandledRejection', (reason) => {
  Logger.error('Ushlanmagan rad etish: ' + String(reason), 'Process');
});

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  setupApp(app);
  const port = app.get(ConfigService<Env, true>).get('API_PORT', { infer: true });
  await app.listen(port);
  Logger.log(`API ishga tushdi: http://localhost:${port} (hujjat: /docs)`, 'Bootstrap');
}

void bootstrap();
