import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { RoleCode } from '../../roles/role-code.enum.js';

@Injectable()
export class GeographyAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    if (request.access?.role !== RoleCode.ADMIN) {
      throw new BusinessException(
        'FORBIDDEN',
        'Access denied',
        HttpStatus.FORBIDDEN,
      );
    }

    // Only the token verifier can attest MFA. The current verifier supplies no attestation.
    const { identity } = request;
    if (
      !identity ||
      !('mfaVerified' in identity) ||
      identity.mfaVerified !== true
    ) {
      throw new BusinessException(
        'MFA_REQUIRED',
        'Verified MFA is required',
        HttpStatus.FORBIDDEN,
      );
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      // Enable writes once the coverage changes and their audit records are atomic.
      throw new ServiceUnavailableException(
        'Central geography auditing is unavailable',
      );
    }
    return true;
  }
}
