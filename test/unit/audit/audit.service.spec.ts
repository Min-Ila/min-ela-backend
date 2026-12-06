import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import {
  AuditCorrelation,
  userAuditContext,
} from '../../../project/src/audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import type { AuditEvent } from '../../../project/src/audit/audit-projections.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const requestId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const event: AuditEvent = {
  ...userAuditContext(
    actorId,
    AuditCorrelation.fromResponse({ getHeader: () => requestId }),
  ),
  eventCategory: 'BUSINESS',
  action: 'GOVERNORATE_STATUS_CHANGED',
  entityType: 'governorate',
  entityId: '1',
  beforeValue: { isActive: false },
  afterValue: { isActive: true },
};

describe('AuditService.append', () => {
  const service = new AuditService();

  it('inserts the projection with the supplied transaction manager and database clock', async () => {
    const insert = vi.fn();
    const transaction = vi.fn();
    const manager = {
      queryRunner: { isTransactionActive: true },
      insert,
      transaction,
    };

    await service.append(manager as unknown as EntityManager, event);

    expect(insert).toHaveBeenCalledExactlyOnceWith(AuditLogEntity, {
      actorType: WorkflowActorType.USER,
      actorId,
      actorRef: null,
      requestId,
      operationId: null,
      reasonCode: null,
      purposeCode: null,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      eventCategory: 'BUSINESS',
      eventVersion: 1,
      beforeValue: { isActive: false },
      afterValue: { isActive: true },
      createdAt: expect.any(Function),
    });
    expect(insert.mock.calls[0][1].createdAt()).toBe('clock_timestamp()');
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([undefined, { isTransactionActive: false }])(
    'requires an active transaction with query runner %j',
    async (queryRunner) => {
      const insert = vi.fn();
      const manager = { insert, queryRunner } as unknown as EntityManager;
      await expect(service.append(manager, event)).rejects.toThrow(
        'An active audit transaction is required',
      );
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it('does not insert an invalid event even with an active transaction', async () => {
    const insert = vi.fn();
    const manager = {
      insert,
      queryRunner: { isTransactionActive: true },
    } as unknown as EntityManager;
    const invalid = {
      ...event,
      afterValue: { isActive: true, accessToken: 'fixture' },
    };
    await expect(service.append(manager, invalid)).rejects.toThrow(
      'Invalid typed audit event',
    );
    expect(insert).not.toHaveBeenCalled();
  });

  it('propagates the insert error to the caller', async () => {
    const failure = new Error('Audit insert failed');
    const insert = vi.fn().mockRejectedValueOnce(failure);
    const manager = {
      insert,
      queryRunner: { isTransactionActive: true },
    } as unknown as EntityManager;
    await expect(service.append(manager, event)).rejects.toBe(failure);
  });
});
