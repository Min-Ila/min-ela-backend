import { InternalServerErrorException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Response } from 'express';

export function requireServerRequestId(
  response: Pick<Response, 'getHeader'>,
): string {
  // configureApp sets this response header with randomUUID() for each request.
  const requestId = response.getHeader('x-request-id');
  if (typeof requestId !== 'string' || !isUUID(requestId, '4')) {
    throw new InternalServerErrorException(
      'Missing or invalid server request ID',
    );
  }
  return requestId;
}
