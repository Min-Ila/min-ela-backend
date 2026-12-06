import { randomUUID } from 'node:crypto';
import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

import { BusinessException } from '../exceptions/business.exception.js';
import type { ErrorDetail } from '../exceptions/business.exception.js';

const CLIENT_ERRORS: Partial<Record<number, readonly [string, string]>> = {
  400: ['BAD_REQUEST', 'Invalid request'],
  401: ['AUTH_REQUIRED', 'Authentication is required'],
  403: ['FORBIDDEN', 'Access denied'],
  404: ['RESOURCE_NOT_FOUND', 'Resource was not found'],
  405: ['METHOD_NOT_ALLOWED', 'Method is not allowed'],
  409: ['CONFLICT', 'Request conflicts with existing data'],
  413: ['PAYLOAD_TOO_LARGE', 'Request body is too large'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type'],
  422: ['UNPROCESSABLE_ENTITY', 'Request could not be processed'],
  429: ['RATE_LIMITED', 'Too many requests'],
};

const SAFE_SERVER_ERRORS = new Map<string, readonly [number, string]>([
  [
    'AUTHENTICATION_SERVICE_UNAVAILABLE',
    [503, 'Authentication service is temporarily unavailable'],
  ],
  [
    'AUTH0_SERVICE_UNAVAILABLE',
    [503, 'Identity provider is temporarily unavailable'],
  ],
  ['AUTH0_INVALID_RESPONSE', [502, 'Invalid identity provider response']],
  [
    'OTP_SERVICE_UNAVAILABLE',
    [503, 'Phone verification is temporarily unavailable'],
  ],
  ['SMS_SERVICE_UNAVAILABLE', [503, 'SMS service is temporarily unavailable']],
  [
    'SMS_PROVIDER_INVALID_RESPONSE',
    [502, 'Invalid response received from SMS provider'],
  ],
  [
    'RATE_LIMIT_SERVICE_UNAVAILABLE',
    [503, 'Request protection is temporarily unavailable'],
  ],
  ['NOT_READY', [503, 'Service is not ready']],
  ['QUOTE_POLICY_NOT_CONFIGURED', [503, 'Quote issuance is unavailable']],
  [
    'ROUTING_UNAVAILABLE',
    [503, 'Road routing service is temporarily unavailable'],
  ],
  ['AREA_BOUNDARY_UNAVAILABLE', [503, 'Area boundary is unavailable']],
  ['LOCATION_DATA_INCONSISTENT', [503, 'Location data is inconsistent']],
  ['ASSESSMENT_UNAVAILABLE', [503, 'Inspection requests are unavailable.']],
  ['BOX_CALCULATOR_UNAVAILABLE', [503, 'The box calculator is unavailable.']],
  [
    'RECENT_AUTHENTICATION_UNAVAILABLE',
    [503, 'Recent authentication is unavailable'],
  ],
  [
    'SOCIAL_CONTACT_STEP_UP_UNAVAILABLE',
    [503, 'Social contact step-up is unavailable'],
  ],
  [
    'SOCIAL_EMAIL_SYNC_UNAVAILABLE',
    [503, 'Social email changes are unavailable'],
  ],
  [
    'EMAIL_SYNC_RETRY',
    [
      503,
      'Email sync is temporarily unavailable. Retry with the same Idempotency-Key',
    ],
  ],
  [
    'CONTACT_CHANGE_RETRY',
    [
      503,
      'Phone change is temporarily unavailable. Retry with the same Idempotency-Key',
    ],
  ],
  [
    'REGISTRATION_RETRY',
    [
      503,
      'Registration is temporarily unavailable. Retry with the same Idempotency-Key',
    ],
  ],
]);

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    if (response.headersSent) {
      response.end();
      return;
    }

    const requestId = String(
      response.getHeader('x-request-id') ?? randomUUID(),
    );
    response.setHeader('x-request-id', requestId);
    response.setHeader('Cache-Control', 'no-store');

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let [code, message] = CLIENT_ERRORS[status] ?? [
      'REQUEST_FAILED',
      'Request could not be completed',
    ];
    let details: ErrorDetail[] = [];

    if (status >= 500) {
      const safe =
        exception instanceof BusinessException
          ? SAFE_SERVER_ERRORS.get(exception.code)
          : undefined;
      if (safe?.[0] === status && exception instanceof BusinessException) {
        code = exception.code;
        message = safe[1];
      } else {
        code = 'INTERNAL_SERVER_ERROR';
        message = 'Internal server error';
      }

      if (code !== 'NOT_READY') {
        this.logger.error(
          `Request failed method=${request.method} status=${status} code=${code} requestId=${requestId}`,
        );
      }
    } else if (exception instanceof BusinessException) {
      ({ code, message, details } = exception);
    }

    response.status(status).json({ error: { code, message, details } });
  }
}
