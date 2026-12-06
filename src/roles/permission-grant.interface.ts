import type { PermissionScope } from './permission-scope.enum.js';

export interface PermissionGrant {
  permissionId: number;
  code: string;
  name: string;
  scope: PermissionScope;
}
