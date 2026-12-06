import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../auth/access-policy.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { requireGeographyStaffSession } from '../services/geography-access.service.js';

@Injectable()
export class GeographyAdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    const { authentication, access } = context
      .switchToHttp()
      .getRequest<AuthRequest>();
    const { account } = requireGeographyStaffSession(authentication);

    if (
      policy?.kind !== 'permission' ||
      policy.intent !== AuthenticationIntent.STAFF_PROTECTED ||
      access?.role !== RoleCode.ADMIN ||
      access.userId !== account.id ||
      access.auth0Id !== account.auth0Id ||
      access.roleId !== account.roleId ||
      access.permission !== policy.code ||
      access.scope !== PermissionScope.ALL
    ) {
      throw new ForbiddenException();
    }

    return true;
  }
}
