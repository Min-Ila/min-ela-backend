import type { EntityManager } from 'typeorm';
import { expect, it, vi } from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../audit/audit-log.entity.js';
import { AuditService } from '../../audit/audit.service.js';
import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { CatalogAuditAdapter } from './catalog-audit.adapter.js';

const context = {
  actorId: 'c38d2826-ca08-4d94-8b78-43f3630b50ea',
  requestId: 'c38d2826-ca08-4d94-8b78-43f3630b50eb',
};

it.each([
  ['service', 'CATALOG_SERVICE_UPDATED'],
  ['service_component', 'CATALOG_SERVICE_COMPONENT_UPDATED'],
  ['package', 'CATALOG_PACKAGE_UPDATED'],
] as const)(
  'maps a %s update to the central audit on the same manager',
  async (entity, action) => {
    const insert = vi.fn();
    const manager = {
      queryRunner: { isTransactionActive: true },
      insert,
    } as unknown as EntityManager;
    const audit = new AuditService();
    const append = vi.spyOn(audit, 'append');
    const adapter = new CatalogAuditAdapter(audit);

    await adapter.recordCatalogChange(manager, {
      ...context,
      entity,
      entityId: 7,
      before: { nameEn: 'Old name' },
      after: { nameEn: 'New name' },
      reason: 'Correct the name',
    });

    expect(append.mock.calls[0]?.[0]).toBe(manager);
    expect(insert).toHaveBeenCalledExactlyOnceWith(AuditLogEntity, {
      ...context,
      actorType: WorkflowActorType.USER,
      entityType: entity,
      entityId: '7',
      action,
      beforeValue: { nameEn: 'Old name' },
      afterValue: { nameEn: 'New name', reason: 'Correct the name' },
      createdAt: expect.any(Function),
    });
  },
);

it.each([
  [
    CatalogImagePurpose.SERVICE_COVER,
    'service',
    'CATALOG_SERVICE_IMAGE_CHANGED',
  ],
  [
    CatalogImagePurpose.PACKAGE_COVER,
    'package',
    'CATALOG_PACKAGE_IMAGE_CHANGED',
  ],
] as const)(
  'records %s image changes and propagates insert failures',
  async (purpose, entityType, action) => {
    const failure = new Error('Audit insert failed');
    const insert = vi.fn().mockRejectedValue(failure);
    const manager = {
      queryRunner: { isTransactionActive: true },
      insert,
    } as unknown as EntityManager;
    const adapter = new CatalogAuditAdapter(new AuditService());

    await expect(
      adapter.record(manager, {
        ...context,
        purpose,
        entityId: 7,
        before: { imageFileId: 'old-image' },
        after: { imageFileId: null },
      }),
    ).rejects.toBe(failure);
    expect(insert).toHaveBeenCalledExactlyOnceWith(AuditLogEntity, {
      ...context,
      actorType: WorkflowActorType.USER,
      entityType,
      entityId: '7',
      action,
      beforeValue: { imageFileId: 'old-image' },
      afterValue: { imageFileId: null },
      createdAt: expect.any(Function),
    });
  },
);
