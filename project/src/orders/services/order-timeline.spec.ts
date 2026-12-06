import type { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import type { RolesService } from '../../roles/roles.service.js';
import { UserStatus } from '../../users/user-status.enum.js';
import type { UsersService } from '../../users/users.service.js';
import { CustomerTimelineEventType as EventType } from '../dto/customer-timeline-response.dto.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrdersService } from './orders.service.js';

const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const ORDER = '00000000-0000-4000-8000-000000000002';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const customer = {
  id: CUSTOMER,
  roleId: 5,
  role: { code: RoleCode.CUSTOMER },
  status: UserStatus.ACTIVE,
};
const createdAt = new Date('2026-12-01T10:00:00Z');
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10));
const initialEvent = {
  eventType: EventType.ORDER_CREATED,
  occurredAt: createdAt.toISOString(),
  status: OrderStatus.DRAFT,
};

function setup(demoEnabled = false) {
  const order = { id: ORDER, createdAt, storageCompletedAt: null };
  const orders = { findOne: vi.fn().mockResolvedValue(order) };
  const history = { find: vi.fn().mockResolvedValue([]) };
  const manager = {
    getRepository: vi.fn((entity: unknown) => {
      if (entity === OrderEntity) return orders;
      if (entity === OrderStatusHistoryEntity) return history;
      throw new Error('Unexpected repository on the timeline read path');
    }),
  };
  const dataSource = {
    transaction: vi.fn(
      async (
        _isolation: string,
        work: (value: typeof manager) => Promise<unknown>,
      ) => work(manager),
    ),
  };
  const users = { findByAuth0Id: vi.fn().mockResolvedValue(customer) };
  const roles = {
    getPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
  };
  const catalog = {
    assertServiceCanStartDraft: vi.fn(),
    resolveDraftPolicy: vi.fn(),
    reviewPackageEligibility: vi.fn(),
  };
  const geography = {
    resolveOwnedCoveredAddress: vi.fn(),
    projectDraftAddressSnapshot: vi.fn(),
  };
  const audit = { appendDraftAudit: vi.fn() };
  const service = new OrdersService(
    dataSource as unknown as DataSource,
    users as unknown as UsersService,
    roles as unknown as RolesService,
    catalog,
    geography,
    { assertNoProtectedReferences: vi.fn() },
    audit,
    new IdempotencyService(),
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: demoEnabled }),
    ),
  );
  return {
    order,
    orders,
    history,
    manager,
    dataSource,
    users,
    roles,
    service,
    catalog,
    geography,
    audit,
  };
}

function transition(
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
  orderVersion: number,
  changedAt: Date,
) {
  return {
    fromStatus,
    toStatus,
    orderVersion,
    changedAt,
    actionCode: 'INTERNAL_ACTION',
    actorType: WorkflowActorType.USER,
    changedBy: 'private-employee-id',
    reason: 'private staff reason',
    id: 'internal-history-id',
  };
}

describe('Customer Timeline (CUS-026)', () => {
  it('returns initial creation from the saved order when history is empty', async () => {
    const ctx = setup();
    // Version gaps are valid; do not infer history from a current status.
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
    });
    expect(await ctx.service.getOrderTimeline(identity, ORDER)).toEqual([
      initialEvent,
    ]);
    expect(ctx.dataSource.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(5, 'orders.read');
    expect(ctx.orders.findOne).toHaveBeenCalledWith({
      where: { id: ORDER, customerId: CUSTOMER },
      select: { id: true, createdAt: true, storageCompletedAt: true },
    });
    expect(ctx.history.find).toHaveBeenCalledWith({
      where: { orderId: ORDER },
      select: {
        fromStatus: true,
        toStatus: true,
        changedAt: true,
        orderVersion: true,
      },
      order: { changedAt: 'ASC', orderVersion: 'ASC' },
    });
  });

  it('returns exactly recorded transitions and chronologically merges storage completion', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      storageCompletedAt: at(4),
      internalNotes: 'internal order notes',
    });
    ctx.history.find.mockResolvedValue([
      transition(OrderStatus.DRAFT, OrderStatus.AWAITING_APPROVAL, 5, at(2)),
      transition(
        OrderStatus.AWAITING_APPROVAL,
        OrderStatus.CONFIRMED,
        9,
        at(3),
      ),
      transition(OrderStatus.CONFIRMED, OrderStatus.COMPLETED, 14, at(5)),
    ]);
    expect(await ctx.service.getOrderTimeline(identity, ORDER)).toEqual([
      initialEvent,
      {
        eventType: EventType.STATUS_CHANGED,
        occurredAt: at(2).toISOString(),
        fromStatus: OrderStatus.DRAFT,
        status: OrderStatus.AWAITING_APPROVAL,
      },
      {
        eventType: EventType.STATUS_CHANGED,
        occurredAt: at(3).toISOString(),
        fromStatus: OrderStatus.AWAITING_APPROVAL,
        status: OrderStatus.CONFIRMED,
      },
      {
        eventType: EventType.STORAGE_COMPLETED,
        occurredAt: at(4).toISOString(),
      },
      {
        eventType: EventType.STATUS_CHANGED,
        occurredAt: at(5).toISOString(),
        fromStatus: OrderStatus.CONFIRMED,
        status: OrderStatus.COMPLETED,
      },
    ]);
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'projects a persisted simulated storage milestone only when enabled (%s)',
    async (enabled) => {
      const ctx = setup(enabled);
      const quoteId = '00000000-0000-4000-8000-000000000005';
      const completedAt = at(5);
      ctx.orders.findOne.mockResolvedValue({
        ...ctx.order,
        status: OrderStatus.COMPLETED,
        version: 9,
        acceptedQuoteId: quoteId,
        completedAt,
        requestConfig: {
          schema_version: 1,
          demoExecution: {
            source: 'DEVELOPMENT_SIMULATED',
            quoteId,
            status: OrderStatus.COMPLETED,
            orderVersion: 9,
            requiresReturnInspection: false,
            storageRequested: true,
            nextTransitionAt: null,
            storageSimulatedCompletedAt: completedAt.toISOString(),
          },
        },
      });
      ctx.history.find.mockResolvedValue([
        transition(
          OrderStatus.IN_PROGRESS,
          OrderStatus.COMPLETED,
          9,
          completedAt,
        ),
      ]);
      const events = await ctx.service.getOrderTimeline(identity, ORDER);
      expect(events.map((e) => e.eventType)).toEqual([
        EventType.ORDER_CREATED,
        ...(enabled ? [EventType.STORAGE_COMPLETED] : []),
        EventType.STATUS_CHANGED,
      ]);
      expect(JSON.stringify(events)).not.toMatch(
        /demoExecution|DEVELOPMENT_SIMULATED|actorType|quoteId/,
      );
      expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'retains storage and completion on a closed order (%s)',
    async (enabled) => {
      const ctx = setup(enabled);
      const quoteId = '00000000-0000-4000-8000-000000000005';
      const completedAt = at(5);
      ctx.orders.findOne.mockResolvedValue({
        ...ctx.order,
        status: OrderStatus.CLOSED,
        version: 10,
        acceptedQuoteId: quoteId,
        completedAt,
        closedAt: at(6),
        requestConfig: {
          schema_version: 1,
          demoExecution: {
            source: 'DEVELOPMENT_SIMULATED',
            quoteId,
            status: OrderStatus.CLOSED,
            orderVersion: 10,
            requiresReturnInspection: false,
            storageRequested: true,
            nextTransitionAt: null,
            closureEvaluatedAt: at(6).toISOString(),
            storageSimulatedCompletedAt: completedAt.toISOString(),
          },
        },
      });
      ctx.history.find.mockResolvedValue([
        transition(
          OrderStatus.IN_PROGRESS,
          OrderStatus.COMPLETED,
          9,
          completedAt,
        ),
        transition(OrderStatus.COMPLETED, OrderStatus.CLOSED, 10, at(6)),
      ]);
      const events = await ctx.service.getOrderTimeline(identity, ORDER);
      expect(events.map((e) => e.eventType)).toEqual([
        EventType.ORDER_CREATED,
        ...(enabled ? [EventType.STORAGE_COMPLETED] : []),
        EventType.STATUS_CHANGED,
        EventType.STATUS_CHANGED,
      ]);
      expect(events.at(-1)).toMatchObject({
        fromStatus: OrderStatus.COMPLETED,
        status: OrderStatus.CLOSED,
        occurredAt: at(6).toISOString(),
      });
      expect(JSON.stringify(events)).not.toMatch(
        /demoExecution|closureEvaluatedAt|DEVELOPMENT_SIMULATED|actorType|quoteId/,
      );
      expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
    },
  );

  it('keeps a stable version-ordered chronology for identical timestamps', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      storageCompletedAt: createdAt,
    });
    ctx.history.find.mockResolvedValue([
      transition(
        OrderStatus.DRAFT,
        OrderStatus.AWAITING_APPROVAL,
        2,
        createdAt,
      ),
      transition(
        OrderStatus.AWAITING_APPROVAL,
        OrderStatus.CONFIRMED,
        5,
        createdAt,
      ),
    ]);
    const events = await ctx.service.getOrderTimeline(identity, ORDER);
    expect(events.map(({ eventType }) => eventType)).toEqual([
      EventType.ORDER_CREATED,
      EventType.STATUS_CHANGED,
      EventType.STATUS_CHANGED,
      EventType.STORAGE_COMPLETED,
    ]);
    expect(events.map(({ status }) => status)).toEqual([
      OrderStatus.DRAFT,
      OrderStatus.AWAITING_APPROVAL,
      OrderStatus.CONFIRMED,
      undefined,
    ]);
  });

  it('returns the same 404 for a missing or foreign order before reading history', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue(null);
    await expect(
      ctx.service.getOrderTimeline(identity, ORDER),
    ).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    expect(ctx.history.find).not.toHaveBeenCalled();
  });

  it('rejects a customer without the required OWN permission before accessing the order', async () => {
    const ctx = setup();
    ctx.roles.getPermissionScope.mockResolvedValue(PermissionScope.ALL);
    await expect(
      ctx.service.getOrderTimeline(identity, ORDER),
    ).rejects.toMatchObject({
      code: 'ORDER_ACCESS_DENIED',
    });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
    expect(ctx.history.find).not.toHaveBeenCalled();
  });

  it('rejects an invalid order ID and inactive customer before history access', async () => {
    const ctx = setup();
    await expect(
      ctx.service.getOrderTimeline(identity, 'invalid'),
    ).rejects.toMatchObject({
      code: 'INVALID_ORDER_ID',
    });
    ctx.users.findByAuth0Id.mockResolvedValue({
      ...customer,
      status: 'INACTIVE',
    });
    await expect(
      ctx.service.getOrderTimeline(identity, ORDER),
    ).rejects.toMatchObject({
      code: 'ORDER_ACCESS_DENIED',
    });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
    expect(ctx.history.find).not.toHaveBeenCalled();
  });
});
