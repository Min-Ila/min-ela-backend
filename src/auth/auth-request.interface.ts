import type { Request } from 'express';

import type { PermissionCode } from '../permissions/permission-registry.js';
import type { PermissionScope } from '../roles/permission-scope.enum.js';
import type { RoleCode } from '../roles/role-code.enum.js';
import type { UserEntity } from '../users/user.entity.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

export interface AccessContext {
  readonly userId: string;
  readonly auth0Id: string;
  readonly roleId: number;
  readonly role: RoleCode;
  readonly permission: PermissionCode;
  readonly scope: PermissionScope.ALL | PermissionScope.OWN;
}

export interface AuthRequest extends Request {
  identity?: JwtIdentity;
  account?: UserEntity;
  access?: AccessContext;
}
