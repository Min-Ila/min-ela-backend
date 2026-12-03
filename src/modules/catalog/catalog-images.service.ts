import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { PermissionRegistry } from '../../permissions/permission-registry.js';
import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { FilesService } from '../files/services/files.service.js';
import type { VerifiedFileActor } from '../files/services/files.service.js';

export const CATALOG_IMAGE_AUDIT = Symbol('CATALOG_IMAGE_AUDIT');

type CatalogImageEdit = {
  purpose: CatalogImagePurpose;
  entityId: number;
  actorId: string;
  requestId: string;
  before: { imageFileId: string | null };
  after: { imageFileId: string | null };
  reason?: string;
};

/** Implemented by the central audit integration using the supplied transaction. */
export interface CatalogImageAudit {
  record(manager: EntityManager, edit: CatalogImageEdit): Promise<void>;
  recordCatalogChange: (
    manager: EntityManager,
    change: {
      entity: 'service' | 'service_component' | 'package';
      entityId: number;
      actorId: string;
      requestId: string;
      before: object;
      after: object;
      reason?: string;
    },
  ) => Promise<void>;
}

export type RecordCatalogChange = CatalogImageAudit['recordCatalogChange'];

export interface CatalogAdminWrite {
  actor: VerifiedFileActor;
  requestId: string;
  record: RecordCatalogChange;
}

export async function auditCatalogChanges<T extends object>(
  write: CatalogAdminWrite,
  manager: EntityManager,
  entity: Parameters<RecordCatalogChange>[1]['entity'],
  entityId: number,
  current: T,
  changes: Partial<T>,
  reason?: string,
): Promise<void> {
  const keys = Object.keys(changes) as (keyof T)[];
  await write.record(manager, {
    entity,
    entityId,
    actorId: write.actor.userId,
    requestId: write.requestId,
    before: Object.fromEntries(keys.map((key) => [key, current[key]])),
    after: changes,
    ...(reason !== undefined && { reason }),
  });
}

@Injectable()
export class CatalogImagesService {
  constructor(
    private readonly files: FilesService,
    @Optional()
    @Inject(CATALOG_IMAGE_AUDIT)
    private readonly audit?: CatalogImageAudit,
  ) {}

  requireAdminWrite(
    actor: VerifiedFileActor,
    requestId: string,
  ): CatalogAdminWrite {
    if (!this.audit?.recordCatalogChange) {
      throw new ServiceUnavailableException(
        'Central catalog auditing is unavailable',
      );
    }
    return {
      actor,
      requestId,
      record: this.audit.recordCatalogChange.bind(this.audit),
    };
  }

  async authorizeEdit(
    purpose: CatalogImagePurpose,
    actor?: VerifiedFileActor,
    requestId?: string,
  ) {
    if (!actor)
      throw new ForbiddenException('Authorized catalog actor is required');
    await this.files.authorizeFileOperation(
      actor,
      purpose === CatalogImagePurpose.SERVICE_COVER
        ? PermissionRegistry.CATALOG_SERVICES_UPDATE.code
        : PermissionRegistry.CATALOG_PACKAGES_UPDATE.code,
    );
    if (!this.audit) {
      throw new ServiceUnavailableException(
        'Catalog image auditing is unavailable',
      );
    }
    if (!requestId) {
      throw new InternalServerErrorException('Missing server request ID');
    }
    return { actor, requestId, audit: this.audit };
  }

  async lockReplacement(
    manager: EntityManager,
    id: string | null | undefined,
    purpose: CatalogImagePurpose,
  ): Promise<void> {
    if (id !== null && id !== undefined) {
      await this.files.lockReadyCatalogCover(manager, id, purpose);
    }
  }

  // Only public catalog reads that already established visibility call this.
  publicUrl(id: string | null, purpose: CatalogImagePurpose) {
    if (id === null) return;
    return this.files.getPublishedCoverUrl(id, purpose);
  }

  async adminUrl(
    id: string | null,
    purpose: CatalogImagePurpose,
    actor?: VerifiedFileActor,
  ) {
    if (id === null || !actor) return;
    await this.files.authorizeFileOperation(
      actor,
      purpose === CatalogImagePurpose.SERVICE_COVER
        ? PermissionRegistry.CATALOG_SERVICES_READ.code
        : PermissionRegistry.CATALOG_PACKAGES_READ.code,
    );
    return this.files.getPublishedCoverUrl(id, purpose);
  }

  requirePackageReason(reason?: string): string {
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BadRequestException('Package image change reason is required');
    }
    return reason.trim();
  }
}
