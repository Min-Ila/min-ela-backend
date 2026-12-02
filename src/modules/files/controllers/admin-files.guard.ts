import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
  applyDecorators,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { AuthRequest } from '../../../auth/auth-request.interface.js';
import { RequirePermission } from '../../../auth/access-policy.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { FilesService } from '../services/files.service.js';
import type {
  FilesPermissionCode,
  VerifiedFileActor,
} from '../services/files.service.js';

const filePermissionKey = Symbol('filePermission');
export const RequireFilePermission = (code: FilesPermissionCode) =>
  applyDecorators(
    RequirePermission(code, [PermissionScope.ALL]),
    SetMetadata(filePermissionKey, code),
  );

export interface AdminFilesRequest {
  fileActor: VerifiedFileActor;
}

@Injectable()
export class AdminFilesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly files: FilesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthRequest & Partial<AdminFilesRequest>>();
    // JwtAuthGuard supplies this identity. The authentication module must
    // explicitly attest MFA; the current verifier never sets this property.
    const identity = request.identity;
    if (!identity)
      throw new UnauthorizedException('Authentication is required');

    const code = this.reflector.get<FilesPermissionCode | undefined>(
      filePermissionKey,
      context.getHandler(),
    );
    if (!code) throw new ForbiddenException('File operation is not authorized');

    const actor = await this.files.authorizeHttpFileActor(
      identity.auth0Id,
      'mfaVerified' in identity && identity.mfaVerified === true,
      code,
    );
    if (code !== PermissionRegistry.FILES_READ.code) {
      // Enable writes only after the central audit integration is in place.
      throw new ServiceUnavailableException(
        'File write auditing is unavailable',
      );
    }

    request.fileActor = actor;
    return true;
  }
}
