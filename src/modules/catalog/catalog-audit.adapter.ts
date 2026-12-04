import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { AuditService } from '../../audit/audit.service.js';
import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import type { CatalogImageAudit } from './catalog-images.service.js';

const updateActions = {
  service: 'CATALOG_SERVICE_UPDATED',
  service_component: 'CATALOG_SERVICE_COMPONENT_UPDATED',
  package: 'CATALOG_PACKAGE_UPDATED',
} as const;

@Injectable()
export class CatalogAuditAdapter implements CatalogImageAudit {
  constructor(private readonly audit: AuditService) {}

  record(
    manager: EntityManager,
    edit: Parameters<CatalogImageAudit['record']>[1],
  ): Promise<void> {
    const isService = edit.purpose === CatalogImagePurpose.SERVICE_COVER;
    return this.audit.append(manager, {
      actorId: edit.actorId,
      requestId: edit.requestId,
      action: isService
        ? 'CATALOG_SERVICE_IMAGE_CHANGED'
        : 'CATALOG_PACKAGE_IMAGE_CHANGED',
      entityType: isService ? 'service' : 'package',
      entityId: String(edit.entityId),
      beforeValue: edit.before,
      afterValue: {
        ...edit.after,
        ...(edit.reason !== undefined && { reason: edit.reason }),
      },
    });
  }

  recordCatalogChange(
    manager: EntityManager,
    change: Parameters<CatalogImageAudit['recordCatalogChange']>[1],
  ): Promise<void> {
    return this.audit.append(manager, {
      actorId: change.actorId,
      requestId: change.requestId,
      action: updateActions[change.entity],
      entityType: change.entity,
      entityId: String(change.entityId),
      beforeValue: change.before,
      afterValue: {
        ...change.after,
        ...(change.reason !== undefined && { reason: change.reason }),
      },
    });
  }
}
