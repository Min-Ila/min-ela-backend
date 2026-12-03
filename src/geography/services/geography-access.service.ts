import { HttpStatus, Injectable } from "@nestjs/common";

import { BusinessException } from "../../common/exceptions/business.exception.js";

import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { UsersService } from "../../users/users.service.js";
import { UserStatus } from "../../users/user-status.enum.js";

import { RolesService } from "../../roles/roles.service.js";
import { RoleCode } from "../../roles/role-code.enum.js";
import { PermissionScope } from "../../roles/permission-scope.enum.js";

import type { PermissionCode } from "../../permissions/permission-registry.js";

@Injectable()
export class GeographyAccessService {
  constructor(
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
  ) {}

  async requireCustomer(
    identity: JwtIdentity,
    permission: PermissionCode,
  ): Promise<string> {
    return this.requireAccess(
      identity,
      permission,
      RoleCode.CUSTOMER,
      PermissionScope.OWN,
    );
  }

  async requireAdmin(
    identity: JwtIdentity,
    permission: PermissionCode,
  ): Promise<string> {
    return this.requireAccess(
      identity,
      permission,
      RoleCode.ADMIN,
      PermissionScope.ALL,
    );
  }

  private async requireAccess(
    identity: JwtIdentity,
    permission: PermissionCode,
    requiredRole: RoleCode,
    requiredScope: PermissionScope,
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

    if (user.role.code !== requiredRole) {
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

    if (scope !== requiredScope) {
      throw new BusinessException(
        "INSUFFICIENT_PERMISSIONS",
        "Insufficient permissions",
        HttpStatus.FORBIDDEN,
      );
    }

    return user.id;
  }
}
