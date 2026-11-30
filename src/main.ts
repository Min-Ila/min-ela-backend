import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import type { Environment } from './config/env.validation.js';
import { configureApp } from './config/configure-app.js';
import { setupSwagger } from './config/swagger.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const config = app.get<ConfigService<Environment, true>>(ConfigService);

  configureApp(app);

  app.enableShutdownHooks();

  if (config.getOrThrow('NODE_ENV', { infer: true }) !== 'production') {
    setupSwagger(app);
  }

  await app.listen(config.getOrThrow('PORT', { infer: true }));
}

void bootstrap();
