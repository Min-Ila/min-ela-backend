import {
  HttpStatus,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  AccessPolicy,
  AuthenticationIntent,
  RequirePermission,
} from '../../auth/access-policy.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { PermissionCode } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { UserStatus } from '../../users/user-status.enum.js';

export const PRICING_HTTP_ADMISSION = Symbol('PRICING_HTTP_ADMISSION');

export const RequirePricingAccess = (code: PermissionCode) =>
  RequirePermission(
    code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  );

export function requirePricingAuthorization(request: AuthRequest) {
  const { authentication, access, revalidateStaffWrite } = request;
  if (
    authentication?.kind !== 'staff-session' ||
    !authentication.sessionId ||
    !access ||
    typeof revalidateStaffWrite !== 'function'
  ) {
    throw new BusinessException(
      'FORBIDDEN',
      'Access denied',
      HttpStatus.FORBIDDEN,
    );
  }
  return { account: authentication.account, access, revalidateStaffWrite };
}

@Injectable()
export class PricingAdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(PRICING_HTTP_ADMISSION) private readonly admissionOpen: boolean,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const { account, access } = requirePricingAuthorization(
      context.switchToHttp().getRequest<AuthRequest>(),
    );
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    if (
      !this.admissionOpen ||
      account.status !== UserStatus.ACTIVE ||
      account.role?.code !== RoleCode.ADMIN ||
      account.role.id !== account.roleId ||
      access.userId !== account.id ||
      access.auth0Id !== account.auth0Id ||
      access.roleId !== account.roleId ||
      access.role !== RoleCode.ADMIN ||
      access.scope !== PermissionScope.ALL ||
      policy?.kind !== 'permission' ||
      policy.intent !== AuthenticationIntent.STAFF_PROTECTED ||
      access.permission !== policy.code ||
      !policy.scopes.includes(PermissionScope.ALL)
    ) {
      throw new BusinessException(
        'FORBIDDEN',
        'Access denied',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
