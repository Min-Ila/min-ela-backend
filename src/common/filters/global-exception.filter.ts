import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';

import type { Response } from 'express';
import { randomUUID } from 'node:crypto';

import { BusinessException } from '../exceptions/business.exception.js';

import type { ErrorDetail } from '../exceptions/business.exception.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();

    const requestId = String(
      response.getHeader('x-request-id') ?? randomUUID(),
    );

    response.setHeader('x-request-id', requestId);

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let code = 'REQUEST_FAILED';
    let message = 'Request could not be completed';
    let details: ErrorDetail[] = [];

    if (status >= 500) {
      code = 'INTERNAL_SERVER_ERROR';
      message = 'Internal server error';

      this.logger.error(`Internal request failure: ${requestId}`);
    } else if (exception instanceof BusinessException) {
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      const errorCodes: Record<number, string> = {
        400: 'BAD_REQUEST',
        401: 'AUTH_REQUIRED',
        403: 'FORBIDDEN',
        404: 'RESOURCE_NOT_FOUND',
        405: 'METHOD_NOT_ALLOWED',
        409: 'CONFLICT',
        422: 'UNPROCESSABLE_ENTITY',
        429: 'RATE_LIMITED',
      };

      code = errorCodes[status] ?? 'REQUEST_FAILED';

      const body = exception.getResponse();

      if (typeof body === 'string') {
        message = body;
      } else if (
        typeof body === 'object' &&
        body !== null &&
        'message' in body
      ) {
        if (Array.isArray(body.message)) {
          code = 'VALIDATION_ERROR';
          message = 'Validation failed';

          details = body.message
            .filter((item): item is string => typeof item === 'string')
            .map((item) => ({
              message: item,
            }));
        } else if (typeof body.message === 'string') {
          message = body.message;
        }
      }
    }

    response.status(status).json({
      error: {
        code,
        message,
        details,
      },
    });
  }
}
