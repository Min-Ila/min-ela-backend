import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { z } from 'zod';

import {
  catalogCoverFields,
  userAuditContext,
  type AuditContext,
  type catalogAuditPayload,
} from '../../audit/audit-event.js';
import { AuditService } from '../../audit/audit.service.js';

export type CatalogAuditChange = z.input<typeof catalogAuditPayload>;

// Retain the existing Catalog Audit injection seam for all Catalog mutations.
export const CATALOG_IMAGE_AUDIT = Symbol('CATALOG_IMAGE_AUDIT');

export interface CatalogImageAudit {
  recordCatalogChange(
    manager: EntityManager,
    context: AuditContext,
    change: CatalogAuditChange,
  ): Promise<void>;
}

@Injectable()
export class CatalogAuditAdapter implements CatalogImageAudit {
  constructor(private readonly audit: AuditService) {}

  recordCatalogChange(
    manager: EntityManager,
    context: AuditContext,
    change: CatalogAuditChange,
  ) {
    return this.audit.append(manager, {
      ...change,
      ...userAuditContext(context.actorId, context.request),
      eventCategory: 'BUSINESS',
    });
  }
}

export function catalogCoverSnapshot(changes: {
  nameAr?: string;
  nameEn?: string;
  description?: string;
  displayOrder?: number;
  isActive?: boolean;
  imageFileId?: string | null;
}) {
  const { isActive, imageFileId } = changes;
  return {
    changedFields: catalogCoverFields.filter(
      (field) => changes[field] !== undefined,
    ),
    ...(isActive !== undefined && { isActive }),
    ...(imageFileId !== undefined && { imageFileId }),
  };
}
