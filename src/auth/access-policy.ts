import { Reflector } from '@nestjs/core';
import type { PermissionCode } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';

type ResourceScope = Exclude<PermissionScope, PermissionScope.TEAM>;

type Policy =
  | { kind: 'public' }
  | { kind: 'identity' }
  | { kind: 'account' }
  | {
      kind: 'permission';
      code: PermissionCode;
      scopes: readonly ResourceScope[];
    };

export const AccessPolicy = Reflector.createDecorator<Policy>();
export const Public = () => AccessPolicy({ kind: 'public' });
export const IdentityOnly = () => AccessPolicy({ kind: 'identity' });
export const ActiveAccount = () => AccessPolicy({ kind: 'account' });
export const RequirePermission = (
  code: PermissionCode,
  scopes: readonly ResourceScope[],
) => AccessPolicy({ kind: 'permission', code, scopes });
