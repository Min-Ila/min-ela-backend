import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AccessPolicy, AuthenticationIntent } from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import { UserStatus } from '../users/user-status.enum.js';
import { PermissionScope } from './permission-scope.enum.js';
import { RoleCode } from './role-code.enum.js';

@Injectable()
export class RbacInspectionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    const { authentication, access } = context
      .switchToHttp()
      .getRequest<AuthRequest>();

    // The global AccessGuard supplies the admitted session and persisted grant.
    if (
      policy?.kind !== 'permission' ||
      policy.intent !== AuthenticationIntent.STAFF_PROTECTED ||
      authentication?.kind !== 'staff-session' ||
      !authentication.sessionId ||
      authentication.account.status !== UserStatus.ACTIVE ||
      authentication.account.role?.code !== RoleCode.ADMIN ||
      access?.role !== RoleCode.ADMIN ||
      access.userId !== authentication.account.id ||
      access.roleId !== authentication.account.roleId ||
      access.roleId !== authentication.account.role.id ||
      access.permission !== policy.code ||
      access.scope !== PermissionScope.ALL
    ) {
      throw new ForbiddenException();
    }

    return true;
  }
}
