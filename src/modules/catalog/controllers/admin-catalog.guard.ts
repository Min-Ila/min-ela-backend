import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { EntityManager } from 'typeorm';

import type { AuditRequest } from '../../../audit/audit-event.js';
import {
  AccessPolicy,
  AuthenticationIntent,
  RequirePermission,
} from '../../../auth/access-policy.js';
import type {
  AuthenticationContext,
  AuthRequest,
} from '../../../auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../../../auth/staff-session-revalidator.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserEntity } from '../../../users/user.entity.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import type { CatalogPermissionCode } from '../../files/services/files.service.js';

export const RequireCatalogAccess = (code: CatalogPermissionCode) =>
  RequirePermission(
    code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
    {
      challengeWhenMissing: true,
    },
  );

export interface CatalogMutationContext {
  authentication: AuthenticationContext | undefined;
  request: AuditRequest;
}

function requireCatalogStaff(
  authentication: AuthenticationContext | undefined,
) {
  if (
    authentication?.kind !== 'staff-session' ||
    !authentication.sessionId ||
    authentication.account.status !== UserStatus.ACTIVE ||
    authentication.account.role?.code !== RoleCode.ADMIN ||
    authentication.account.role.id !== authentication.account.roleId
  ) {
    throw new ForbiddenException();
  }
  return authentication;
}

@Injectable()
export class AdminCatalogGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    const { authentication, access } = context
      .switchToHttp()
      .getRequest<AuthRequest>();
    const { account } = requireCatalogStaff(authentication);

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

@Injectable()
export class CatalogAccessService {
  constructor(
    private readonly roles: RolesService,
    private readonly sessions: StaffSessionRevalidator,
  ) {}

  async requireCurrentAdmin(
    manager: EntityManager,
    authentication: AuthenticationContext | undefined,
    permission: CatalogPermissionCode,
  ): Promise<string> {
    const session = requireCatalogStaff(authentication);
    const actor = await manager
      .getRepository(UserEntity)
      .createQueryBuilder('actor')
      .select(['actor.id', 'actor.roleId'])
      .innerJoin('actor.role', 'actor_role')
      .where(
        'actor.id = :id AND actor.roleId = :roleId AND actor.auth0Id = :auth0Id',
        {
          id: session.account.id,
          roleId: session.account.roleId,
          auth0Id: session.account.auth0Id,
        },
      )
      .andWhere('actor.status = :status AND actor_role.code = :role', {
        status: UserStatus.ACTIVE,
        role: RoleCode.ADMIN,
      })
      .setLock('pessimistic_read', undefined, ['actor', 'actor_role'])
      .getOne();

    if (
      !actor ||
      (await this.roles.lockPermissionScope(
        manager,
        actor.roleId,
        permission,
      )) !== PermissionScope.ALL
    ) {
      throw new ForbiddenException();
    }
    await this.sessions.assertCurrent(manager, session);
    return actor.id;
  }
}
