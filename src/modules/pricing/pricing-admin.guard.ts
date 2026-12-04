import {
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AccessPolicy } from '../../auth/access-policy.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';

/** The global AccessGuard has already authenticated and authorized the account. */
@Injectable()
export class PricingAdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { identity, access } = context.switchToHttp().getRequest<AuthRequest>();
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    if (
      !identity ||
      !access ||
      access.auth0Id !== identity.auth0Id ||
      access.role !== RoleCode.ADMIN ||
      access.scope !== PermissionScope.ALL ||
      policy?.kind !== 'permission' ||
      access.permission !== policy.code ||
      !policy.scopes.includes(PermissionScope.ALL)
    ) {
      throw new BusinessException('FORBIDDEN', 'Access denied', HttpStatus.FORBIDDEN);
    }
    if (!('mfaVerified' in identity) || identity.mfaVerified !== true) {
      throw new BusinessException('MFA_REQUIRED', 'Verified MFA is required', HttpStatus.FORBIDDEN);
    }
    return true;
  }
}
