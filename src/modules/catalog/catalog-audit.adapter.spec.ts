import type { EntityManager } from 'typeorm';
import { expect, it, vi } from 'vitest';

import { AuditCorrelation } from '../../audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../audit/audit-log.entity.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  CatalogAuditAdapter,
  type CatalogAuditChange,
} from './catalog-audit.adapter.js';

const actorId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
const requestId = 'c38d2826-ca08-4d94-8b78-43f3630b50eb';
const context = {
  actorId,
  request: AuditCorrelation.fromTrustedRequestId(requestId),
};

const changes: CatalogAuditChange[] = [
  {
    action: 'CATALOG_SERVICE_UPDATED',
    entityType: 'service',
    entityId: '7',
    afterValue: { changedFields: ['nameEn'] },
  },
  {
    action: 'CATALOG_COMPONENT_UPDATED',
    entityType: 'service_component',
    entityId: '7',
    afterValue: { changedFields: ['description'] },
  },
  {
    action: 'CATALOG_PACKAGE_UPDATED',
    entityType: 'package',
    entityId: '7',
    afterValue: { changedFields: ['nameEn'] },
  },
];

it.each(changes)(
  'maps $entityType updates to central Audit on the same manager',
  async (edit) => {
    const insert = vi.fn();
    const manager = {
      queryRunner: { isTransactionActive: true },
      insert,
    } as unknown as EntityManager;
    const audit = new AuditService();
    const append = vi.spyOn(audit, 'append');

    await new CatalogAuditAdapter(audit).recordCatalogChange(
      manager,
      context,
      edit,
    );

    expect(append.mock.calls[0]?.[0]).toBe(manager);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      AuditLogEntity,
      expect.objectContaining({
        ...edit,
        actorId,
        requestId,
        actorType: WorkflowActorType.USER,
        eventCategory: 'BUSINESS',
        eventVersion: 1,
        beforeValue: null,
      }),
    );
  },
);

it.each([
  ['service', 'CATALOG_SERVICE_UPDATED'],
  ['package', 'CATALOG_PACKAGE_UPDATED'],
] as const)(
  'records %s cover changes and propagates insert failures',
  async (entityType, action) => {
    const failure = new Error('Audit insert failed');
    const insert = vi.fn().mockRejectedValue(failure);
    const manager = {
      queryRunner: { isTransactionActive: true },
      insert,
    } as unknown as EntityManager;
    const edit = {
      action,
      entityType,
      entityId: '7',
      afterValue: { changedFields: ['imageFileId'], imageFileId: null },
    } as CatalogAuditChange;
    const adapter = new CatalogAuditAdapter(new AuditService());

    await expect(
      adapter.recordCatalogChange(manager, context, edit),
    ).rejects.toBe(failure);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      AuditLogEntity,
      expect.objectContaining(edit),
    );
  },
);
