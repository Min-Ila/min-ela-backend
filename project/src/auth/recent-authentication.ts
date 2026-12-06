import { HttpStatus } from '@nestjs/common';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

export const RECENT_AUTHENTICATION_SECONDS = 600;

export function requireRecentAuthentication(
  identity: JwtIdentity,
  providerConnection: string,
): NonNullable<JwtIdentity['recentAuthentication']> {
  const evidence = identity.recentAuthentication;
  const now = Date.now() / 1000;
  if (
    !evidence ||
    evidence.connection !== providerConnection ||
    evidence.authenticatedAt > now ||
    now >= evidence.authenticatedAt + RECENT_AUTHENTICATION_SECONDS ||
    now >= identity.expiresAt
  ) {
    throw new BusinessException(
      'RECENT_AUTHENTICATION_REQUIRED',
      'A recent supported sign-in is required',
      HttpStatus.FORBIDDEN,
    );
  }
  return evidence;
}
