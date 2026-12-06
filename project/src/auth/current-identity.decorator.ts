import {
  createParamDecorator,
  HttpStatus,
  type ExecutionContext,
} from '@nestjs/common';

import { BusinessException } from '../common/exceptions/business.exception.js';

import type { AuthRequest } from './auth-request.interface.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

export function extractCurrentIdentity(
  _data: unknown,
  context: ExecutionContext,
): JwtIdentity {
  const request = context.switchToHttp().getRequest<AuthRequest>();

  if (!request.identity) {
    throw new BusinessException(
      'AUTHENTICATION_REQUIRED',
      'Authentication is required',
      HttpStatus.UNAUTHORIZED,
    );
  }

  return request.identity;
}

export const CurrentIdentity = createParamDecorator(extractCurrentIdentity);
