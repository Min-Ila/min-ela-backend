import { applyDecorators } from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiProperty,
  ApiResponse,
} from '@nestjs/swagger';

class ErrorDetailDto {
  @ApiProperty({ example: 'phone' })
  field!: string;

  @ApiProperty({ example: 'phone must be a string' })
  message!: string;
}

class ErrorBodyDto {
  @ApiProperty({ example: 'VALIDATION_ERROR' })
  code!: string;

  @ApiProperty({ example: 'Validation failed' })
  message!: string;

  @ApiProperty({ type: [ErrorDetailDto] })
  details!: ErrorDetailDto[];
}

class ErrorResponseDto {
  @ApiProperty({ type: ErrorBodyDto })
  error!: ErrorBodyDto;
}

const standardErrors = {
  400: 'Malformed request, invalid input or validation error',
  401: 'API access token is missing, invalid or expired',
  403: 'Identity, account, permission or required verification is ineligible',
  409: 'Request conflicts with account state or a previous operation',
  413: 'Request body exceeds the configured limit',
  429: 'Request or OTP quota exceeded. HTTP limiter responses include Retry-After.',
  500: 'Unexpected server error',
  502: 'Identity provider returned an invalid response',
  503: 'A required service or authentication capability is unavailable',
} as const;

export function ApiIamOperation(
  summary: string,
  status: number,
  type: (new () => object) | [new () => object],
  errors: readonly (keyof typeof standardErrors)[],
  options?: { idempotent?: boolean; description?: string },
) {
  const headers = {
    'X-Request-Id': {
      description: 'Server-generated request correlation ID',
      schema: { type: 'string', format: 'uuid' },
    },
    'Cache-Control': { schema: { type: 'string', example: 'no-store' } },
  };
  const responseErrors = new Set<keyof typeof standardErrors>([...errors, 500]);
  if (responseErrors.has(400)) responseErrors.add(413);
  return applyDecorators(
    ApiOperation({ summary, description: options?.description }),
    ApiResponse({ status, type, headers }),
    ...[...responseErrors].map((code) =>
      ApiResponse({
        status: code,
        description: standardErrors[code],
        type: ErrorResponseDto,
        headers:
          code === 429
            ? {
                ...headers,
                'Retry-After': {
                  description:
                    'Seconds to wait when the HTTP limiter throttles the request',
                  schema: { type: 'integer' },
                },
              }
            : headers,
      }),
    ),
    ...(options?.idempotent
      ? [
          ApiHeader({
            name: 'Idempotency-Key',
            required: true,
            description:
              'Reuse the same value for retries of the same request within 24 hours.',
            schema: {
              type: 'string',
              minLength: 1,
              maxLength: 200,
              pattern: '^[A-Za-z0-9._~-]+$',
              example: 'request-4f1548e1',
            },
          }),
        ]
      : []),
  );
}
