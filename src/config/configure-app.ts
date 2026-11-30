import {
  type INestApplication,
  type ValidationError,
  ValidationPipe,
  VersioningType,
  HttpStatus,
} from '@nestjs/common';

import type { Request, Response, NextFunction } from 'express';

import { randomUUID } from 'node:crypto';

import { BusinessException } from '../common/exceptions/business.exception.js';

import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';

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

export function configureApp(app: INestApplication): void {
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('x-request-id', randomUUID());
    next();
  });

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
}
