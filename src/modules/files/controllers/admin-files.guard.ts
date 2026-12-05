import {
  ForbiddenException,
  Injectable,
  SetMetadata,
  applyDecorators,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { AuthRequest } from '../../../auth/auth-request.interface.js';
import {
  AccessPolicy,
  AuthenticationIntent,
  RequirePermission,
} from '../../../auth/access-policy.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import type {
  FilesPermissionCode,
  VerifiedFileActor,
} from '../services/files.service.js';

const filePermissionKey = Symbol('filePermission');
export const RequireFilePermission = (code: FilesPermissionCode) =>
  applyDecorators(
    RequirePermission(
      code,
      [PermissionScope.ALL],
      AuthenticationIntent.STAFF_PROTECTED,
    ),
    SetMetadata(filePermissionKey, code),
  );

export interface AdminFilesRequest {
  fileActor: VerifiedFileActor;
}

@Injectable()
export class AdminFilesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<AuthRequest & Partial<AdminFilesRequest>>();
    const code = this.reflector.get<FilesPermissionCode | undefined>(
      filePermissionKey,
      context.getHandler(),
    );
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    const { authentication, access } = request;
    if (
      !code ||
      policy?.kind !== 'permission' ||
      policy.code !== code ||
      policy.intent !== AuthenticationIntent.STAFF_PROTECTED ||
      authentication?.kind !== 'staff-session' ||
      authentication.account.status !== UserStatus.ACTIVE ||
      authentication.account.role?.code !== RoleCode.ADMIN ||
      access?.userId !== authentication.account.id ||
      access.roleId !== authentication.account.roleId ||
      access.permission !== code ||
      access.scope !== PermissionScope.ALL
    )
      throw new ForbiddenException('File operation is not authorized');
    request.fileActor = {
      userId: authentication.account.id,
      mfaVerified: true,
    };
    return true;
  }
}
