import {
  type ValidationError,
  ValidationPipe,
  VersioningType,
  HttpStatus,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

import { randomUUID } from 'node:crypto';

import { BusinessException } from '../common/exceptions/business.exception.js';

import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import type { Environment } from './env.validation.js';
import { setupSwagger } from './swagger.config.js';

function formatValidationErrors(
  errors: ValidationError[],
  parent = '',
): { field: string; message: string }[] {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;

    const details = Object.values(error.constraints ?? {}).map((message) => ({
      field,
      message,
    }));

    return [...details, ...formatValidationErrors(error.children ?? [], field)];
  });
}

export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Environment, true>>(ConfigService);
  const environment = config.getOrThrow('NODE_ENV', { infer: true });
  const production = environment === 'production';
  const origins = new Set(
    config.get('CORS_ALLOWED_ORIGINS', { infer: true }) ??
      (environment === 'development'
        ? ['http://localhost:5173', 'http://127.0.0.1:5173']
        : []),
  );
  const proxies = config.getOrThrow('TRUSTED_PROXY_ADDRESSES', { infer: true });
  const swagger =
    !production &&
    (config.get('SWAGGER_ENABLED', { infer: true }) ??
      environment === 'development');
  const bodyLimit = config.getOrThrow('HTTP_BODY_LIMIT_BYTES', { infer: true });
  app.set('trust proxy', proxies.length ? proxies : false);
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('x-request-id', randomUUID());
    next();
  });

  const headers = helmet({
    strictTransportSecurity: production,
    contentSecurityPolicy: production
      ? undefined
      : { directives: { upgradeInsecureRequests: null } },
  });
  const swaggerHeaders = helmet({
    strictTransportSecurity: false,
    contentSecurityPolicy: {
      directives: {
        styleSrc: ["'self'", "'unsafe-inline'"],
        upgradeInsecureRequests: null,
      },
    },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const docs =
      swagger && (req.path === '/docs' || req.path.startsWith('/docs/'));
    (docs ? swaggerHeaders : headers)(req, res, next);
  });
  app.enableCors({
    origin: (origin, callback) =>
      callback(null, origin !== undefined && origins.has(origin)),
    credentials: config.getOrThrow('CORS_ALLOW_CREDENTIALS', { infer: true }),
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-CSRF-Token',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'Location'],
  });
  app.useBodyParser('json', { limit: bodyLimit });
  app.useBodyParser('urlencoded', { limit: bodyLimit, extended: false });

  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,

      transformOptions: {
        enableImplicitConversion: false,
      },

      validationError: {
        target: false,
        value: false,
      },

      exceptionFactory: (errors) =>
        new BusinessException(
          'VALIDATION_ERROR',
          'Validation failed',
          HttpStatus.BAD_REQUEST,
          formatValidationErrors(errors),
        ),
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
  if (swagger) setupSwagger(app);
}
