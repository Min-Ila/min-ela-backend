import { ForbiddenException, HttpStatus, Injectable } from "@nestjs/common";

import type { EntityManager } from "typeorm";

import type { AuditRequest } from "../../audit/audit-event.js";
import type { AuthenticationContext } from "../../auth/auth-request.interface.js";
import { StaffSessionRevalidator } from "../../auth/staff-session-revalidator.js";
import { UserEntity } from "../../users/user.entity.js";
import { BusinessException } from "../../common/exceptions/business.exception.js";

import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { UsersService } from "../../users/users.service.js";
import { UserStatus } from "../../users/user-status.enum.js";

import { RolesService } from "../../roles/roles.service.js";
import { RoleCode } from "../../roles/role-code.enum.js";
import { PermissionScope } from "../../roles/permission-scope.enum.js";

import type { PermissionCode } from "../../permissions/permission-registry.js";

export interface GeographyMutationContext {
  authentication: AuthenticationContext | undefined;
  request: AuditRequest;
}

export function requireGeographyStaffSession(
  authentication: AuthenticationContext | undefined,
): Extract<AuthenticationContext, { kind: "staff-session" }> {
  if (
    authentication?.kind !== "staff-session" ||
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
export class GeographyAccessService {
  constructor(
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
    private readonly sessions: StaffSessionRevalidator,
  ) {}

  async requireCustomer(
    identity: JwtIdentity,
    permission: PermissionCode,
  ): Promise<string> {
    const user = await this.usersService.findByAuth0Id(identity.auth0Id);

    if (!user) {
      throw new BusinessException(
        "AUTHENTICATION_REQUIRED",
        "Authentication is required",
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new BusinessException(
        "ACCOUNT_NOT_ACTIVE",
        "User account is not active",
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.role.code !== RoleCode.CUSTOMER) {
      throw new BusinessException(
        "INSUFFICIENT_PERMISSIONS",
        "Insufficient permissions",
        HttpStatus.FORBIDDEN,
      );
    }

    const scope = await this.rolesService.getPermissionScope(
      user.roleId,
      permission,
    );

    if (scope !== PermissionScope.OWN) {
      throw new BusinessException(
        "INSUFFICIENT_PERMISSIONS",
        "Insufficient permissions",
        HttpStatus.FORBIDDEN,
      );
    }

    return user.id;
  }

  async requireCurrentAdmin(
    manager: EntityManager,
    authentication: AuthenticationContext | undefined,
    permission: PermissionCode,
  ): Promise<string> {
    const session = requireGeographyStaffSession(authentication);
    const actor = await manager
      .getRepository(UserEntity)
      .createQueryBuilder("actor")
      .select(["actor.id", "actor.roleId"])
      .innerJoin("actor.role", "actor_role")
      .where("actor.id = :id AND actor.roleId = :roleId", {
        id: session.account.id,
        roleId: session.account.roleId,
      })
      .andWhere("actor.status = :status AND actor_role.code = :role", {
        status: UserStatus.ACTIVE,
        role: RoleCode.ADMIN,
      })
      .setLock("pessimistic_read", undefined, ["actor", "actor_role"])
      .getOne();

    if (
      !actor ||
      (await this.rolesService.lockPermissionScope(
        manager,
        actor.roleId,
        permission,
      )) !== PermissionScope.ALL
    ) {
      throw new ForbiddenException();
    }
    // The Staff resolver can take profile, security, factor and session locks here.
    await this.sessions.assertCurrent(manager, session);
    return actor.id;
  }
}
