import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../audit/audit-log.entity.js';
import { AuditService } from '../../audit/audit.service.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import type { DraftAuditEvent } from '../services/order-audit.port.js';
import { OrdersAuditAdapter } from './audit.adapter.js';

const actorId = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000099';
const before = {
  id: '00000000-0000-4000-8000-000000000002',
  orderNumber: 'ORD-000001',
  serviceId: 3,
  packageId: null,
  status: OrderStatus.DRAFT,
  version: 1,
};
const updated = { ...before, version: 2, customerNotes: 'private notes' };
const replacement = {
  ...before,
  id: '00000000-0000-4000-8000-000000000003',
  orderNumber: 'ORD-000002',
};
const context = { actorId, requestId };
const events: Exclude<
  DraftAuditEvent,
  { action: 'ORDER_ASSESSMENT_QUOTE_ISSUED' | 'ORDER_DEMO_EXECUTION_ADVANCED' }
>[] = [
  { ...context, action: 'DRAFT_CREATED', before: null, after: before },
  { ...context, action: 'DRAFT_UPDATED', before, after: updated },
  { ...context, action: 'DRAFT_DELETED', before: updated, after: null },
  {
    ...context,
    action: 'DRAFT_RESTARTED',
    before: updated,
    after: replacement,
  },
];
function setup() {
  const insert = vi.fn().mockResolvedValue(undefined);
  const manager = { queryRunner: { isTransactionActive: true }, insert };
  return {
    manager,
    insert,
    adapter: new OrdersAuditAdapter(new AuditService()),
  };
}

describe('Orders Audit integration using the shared AuditService', () => {
  it('projects redacted create, update, delete and restart events into the actual audit insert contract', async () => {
    const ctx = setup();
    for (const event of events)
      await ctx.adapter.appendDraftAudit(
        event,
        ctx.manager as unknown as EntityManager,
      );
    expect(ctx.insert).toHaveBeenCalledTimes(4);
    for (const [i, event] of events.entries()) {
      expect(ctx.insert).toHaveBeenNthCalledWith(
        i + 1,
        AuditLogEntity,
        expect.objectContaining({
          actorId,
          requestId,
          actorType: WorkflowActorType.USER,
          action: event.action,
          entityType: 'order',
          entityId: before.id,
        }),
      );
      const stored = ctx.insert.mock.calls[i][1];
      expect(stored.beforeValue ?? null).toEqual(
        event.before ? { ...before, version: event.before.version } : null,
      );
      expect(stored.afterValue ?? null).toEqual(
        event.after
          ? {
              ...before,
              id: event.after.id,
              orderNumber: event.after.orderNumber,
              version: event.after.version,
            }
          : null,
      );
      expect(JSON.stringify(stored)).not.toContain('private notes');
    }
  });

  it('attributes simulated assessment completion to SYSTEM, not a customer or employee', async () => {
    const ctx = setup();
    await ctx.adapter.appendDraftAudit(
      {
        action: 'ORDER_ASSESSMENT_QUOTE_ISSUED',
        operationId: requestId,
        before: { ...before, status: OrderStatus.AWAITING_INSPECTION },
        after: {
          ...before,
          version: 2,
          status: OrderStatus.AWAITING_APPROVAL,
          approvedTripCount: 2,
          assessmentSource: 'DEVELOPMENT_SIMULATED',
        },
      },
      ctx.manager as unknown as EntityManager,
    );
    expect(ctx.insert).toHaveBeenCalledWith(
      AuditLogEntity,
      expect.objectContaining({
        actorType: WorkflowActorType.SYSTEM,
        actorId: null,
        actorRef: 'development-assessment',
        operationId: requestId,
        requestId: null,
      }),
    );
  });

  it('fails closed outside a transaction, on invalid request ID and on persistence failure', async () => {
    const ctx = setup();
    ctx.manager.queryRunner.isTransactionActive = false;
    await expect(
      ctx.adapter.appendDraftAudit(
        events[0],
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toThrow('active audit transaction');
    ctx.manager.queryRunner.isTransactionActive = true;
    await expect(
      ctx.adapter.appendDraftAudit(
        { ...events[0], requestId: 'spoofed' },
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toThrow('Invalid server request ID');
    expect(ctx.insert).not.toHaveBeenCalled();
    const failure = new Error('audit insert failed');
    ctx.insert.mockRejectedValueOnce(failure);
    await expect(
      ctx.adapter.appendDraftAudit(
        events[0],
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toBe(failure);
  });
});
