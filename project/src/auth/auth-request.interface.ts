import type { Request } from 'express';
import type { EntityManager } from 'typeorm';

import type { PermissionCode } from '../permissions/permission-registry.js';
import type { PermissionScope } from '../roles/permission-scope.enum.js';
import type { RoleCode } from '../roles/role-code.enum.js';
import type { UserEntity } from '../users/user.entity.js';
import type { RestrictedAuthenticationIntent } from './access-policy.js';
import type { JwtIdentity } from './jwt-identity.interface.js';
import type { BoundStaffFlow } from './staff-browser-flows.js';

export interface AccessContext {
  readonly userId: string;
  readonly auth0Id: string;
  readonly roleId: number;
  readonly role: RoleCode;
  readonly permission: PermissionCode;
  readonly scope: PermissionScope.ALL | PermissionScope.OWN;
}

export interface AuthRequest extends Request {
  authentication?: AuthenticationContext;
  identity?: JwtIdentity;
  account?: UserEntity;
  access?: AccessContext;
  revalidateStaffWrite?: (manager: EntityManager) => Promise<void>;
  staffFlow?: BoundStaffFlow;
}

export interface BearerIdentityContext {
  readonly kind: 'bearer-identity';
  readonly identity: JwtIdentity;
}

export interface LocalAccountContext {
  readonly kind: 'local-account';
  readonly identity: JwtIdentity;
  readonly account: UserEntity;
}

interface StaffSessionContext {
  readonly kind: 'staff-session';
  readonly sessionId: string;
  readonly account: UserEntity;
}

interface StaffRestrictedContext {
  readonly kind: 'staff-restricted';
  readonly intent: RestrictedAuthenticationIntent;
}

export type AuthenticationContext =
  | BearerIdentityContext
  | LocalAccountContext
  | StaffSessionContext
  | StaffRestrictedContext;
