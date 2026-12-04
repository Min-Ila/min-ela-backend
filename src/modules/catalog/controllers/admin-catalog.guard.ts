import {
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  applyDecorators,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

import type { AuthRequest } from '../../../auth/auth-request.interface.js';
import { RequirePermission } from '../../../auth/access-policy.js';
import { requireServerRequestId } from '../../../common/require-server-request-id.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { FilesService } from '../../files/services/files.service.js';
import type {
  CatalogPermissionCode,
  VerifiedFileActor,
} from '../../files/services/files.service.js';
import { CatalogImagesService } from '../catalog-images.service.js';
import type { CatalogAdminWrite } from '../catalog-images.service.js';

const accessKey = Symbol('catalogAccess');
type CatalogAccess = { code: CatalogPermissionCode; write: boolean };
export const RequireCatalogAccess = (
  code: CatalogPermissionCode,
  write = false,
) =>
  applyDecorators(
    RequirePermission(code, [PermissionScope.ALL]),
    SetMetadata(accessKey, { code, write } satisfies CatalogAccess),
  );

export interface AdminCatalogRequest {
  catalogActor: VerifiedFileActor;
  catalogWrite?: CatalogAdminWrite;
}

@Injectable()
export class AdminCatalogGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly files: FilesService,
    private readonly images: CatalogImagesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthRequest & Partial<AdminCatalogRequest>>();
    const identity = request.identity;
    if (!identity)
      throw new UnauthorizedException('Authentication is required');
    const access = this.reflector.get<CatalogAccess | undefined>(
      accessKey,
      context.getHandler(),
    );
    if (!access)
      throw new ForbiddenException('Catalog operation is not authorized');

    const actor = await this.files.authorizeHttpFileActor(
      identity.auth0Id,
      'mfaVerified' in identity && identity.mfaVerified === true,
      access.code,
    );
    request.catalogActor = actor;
    if (access.write)
      request.catalogWrite = this.images.requireAdminWrite(
        actor,
        requireServerRequestId(context.switchToHttp().getResponse<Response>()),
      );
    return true;
  }
}
