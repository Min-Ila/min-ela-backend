import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { OrdersAuditAdapter } from '../adapters/audit.adapter.js';
import { AuditService } from '../../audit/audit.service.js';
import { AuditLogEntity } from '../../audit/audit-log.entity.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import {
  demoExecutionScope,
  DEMO_EXECUTION_STEP_MS,
  startDemoExecution,
  demoExecutionSchema,
} from './demo-order-execution.js';
import { DemoOrderExecutionService } from './demo-order-execution.service.js';
import type { CustomerQuoteOrderFacts } from './order-quote-reader.types.js';
import { readDraftConfig } from './draft-request-config.js';

const id = '00000000-0000-4000-8000-000000000001';
const quoteId = '00000000-0000-4000-8000-000000000002';
const customerId = '00000000-0000-4000-8000-000000000003';
const initial = new Date('2026-12-05T12:00:00Z');

function fixture(
  boxes = false,
  storage = false,
  enabled = true,
  environment = 'test',
) {
  const scope = {
    source: 'DEVELOPMENT_SIMULATED' as const,
    requiresReturnInspection: boxes,
    storageRequested: storage,
  };
  const order = {
    id,
    orderNumber: 'ORD-000001',
    customerId,
    serviceId: 3,
    packageId: null,
    status: OrderStatus.CONFIRMED,
    version: 6,
    acceptedQuoteId: quoteId,
    confirmedAt: initial,
    warehouseId: null,
    completedAt: null,
    cancelledAt: null,
    closedAt: null,
    storageCompletedAt: null,
    storageCompletedBy: null,
    requestConfig: {
      schema_version: 1,
      demoExecution: startDemoExecution(scope, quoteId, 6, initial),
    },
  };
  let history: OrderStatusHistoryEntity[] = [];
  const orders = {
    find: vi.fn().mockResolvedValue([{ id, version: 6 }]),
    findOne: vi.fn(async () => structuredClone(order)),
    update: vi.fn(async (_where: unknown, patch: object) => {
      Object.assign(order, patch);
      return { affected: 1 };
    }),
  };
  const historyRepo = {
    find: vi.fn(async () => structuredClone(history)),
    insert: vi.fn(async (row: OrderStatusHistoryEntity) => {
      history.push(row);
    }),
  };
  const auditInsert = vi.fn().mockResolvedValue(undefined);
  const manager = {
    queryRunner: { isTransactionActive: true },
    getRepository: vi.fn((entity) => {
      if (entity === OrderEntity) return orders;
      if (entity === OrderStatusHistoryEntity) return historyRepo;
      throw new Error('Unexpected repository');
    }),
    insert: auditInsert,
  };
  const source = {
    getRepository: vi.fn(() => orders),
    transaction: vi.fn(
      async (work: (manager: EntityManager) => Promise<unknown>) => {
        const savedOrder = structuredClone(order);
        const savedHistory = [...history];
        try {
          return await work(manager as unknown as EntityManager);
        } catch (error) {
          Object.assign(order, savedOrder);
          history = savedHistory;
          throw error;
        }
      },
    ),
  };
  const policy = new DemoCustomerFlowPolicy(
    new ConfigService({ NODE_ENV: environment, DEMO_CUSTOMER_FLOW: enabled }),
  );
  const svc = new DemoOrderExecutionService(
    source as unknown as DataSource,
    policy,
    new OrdersAuditAdapter(new AuditService()),
  );
  return {
    order,
    orders,
    historyRepo,
    auditInsert,
    source,
    svc,
    history: () => history,
    job: () => ({ id, version: order.version }),
  };
}

describe('Development order execution', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(initial);
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    'uses only the required status sequence (boxes=%s, storage=%s)',
    async (boxes, storage) => {
      const c = fixture(boxes, storage);
      const sequence = [
        OrderStatus.SCHEDULED,
        OrderStatus.IN_PROGRESS,
        ...(boxes ? [OrderStatus.RETURN_INSPECTION] : []),
        OrderStatus.COMPLETED,
        OrderStatus.CLOSED,
      ];
      expect(await c.svc.advance(c.job())).toBe(false);
      for (const status of sequence) {
        const record = readDraftConfig(c.order.requestConfig).demoExecution!;
        const stale = c.job();
        vi.setSystemTime(new Date(record.nextTransitionAt!));
        expect(await c.svc.advance(stale)).toBe(true);
        expect(c.order.status).toBe(status);
        expect(await c.svc.advance(stale)).toBe(false);
        expect(await c.svc.advance(c.job())).toBe(false);
        expect(c.historyRepo.insert).toHaveBeenLastCalledWith(
          expect.objectContaining({
            orderId: id,
            fromStatus: record.status,
            toStatus: status,
            orderVersion: c.order.version,
            actorType: 'SYSTEM',
            changedBy: null,
            reason: 'DEVELOPMENT_SIMULATED',
          }),
        );
        expect(c.auditInsert).toHaveBeenLastCalledWith(
          AuditLogEntity,
          expect.objectContaining({
            action: 'ORDER_DEMO_EXECUTION_ADVANCED',
            actorRef: 'development-order-execution',
            actorId: null,
            afterValue: expect.objectContaining({
              status,
              executionSource: 'DEVELOPMENT_SIMULATED',
            }),
          }),
        );
      }
      expect(c.history()).toHaveLength(sequence.length);
      const completion = c
        .history()
        .find((row) => row.toStatus === OrderStatus.COMPLETED)!;
      expect(c.order.completedAt).toEqual(completion.changedAt);
      expect(c.order.closedAt).toEqual(new Date());
      expect(c.historyRepo.insert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          fromStatus: OrderStatus.COMPLETED,
          toStatus: OrderStatus.CLOSED,
          actionCode: 'DEMO_COMPLETION_EVALUATED',
        }),
      );
      expect(c.auditInsert).toHaveBeenLastCalledWith(
        AuditLogEntity,
        expect.objectContaining({
          afterValue: expect.objectContaining({
            status: OrderStatus.CLOSED,
            closureEvaluatedAt: new Date().toISOString(),
          }),
        }),
      );
      expect(c.order.storageCompletedAt).toBeNull();
      expect(c.order.storageCompletedBy).toBeNull();
      expect(
        c.order.requestConfig.demoExecution.storageSimulatedCompletedAt,
      ).toEqual(storage ? completion.changedAt.toISOString() : undefined);
      vi.advanceTimersByTime(10 * DEMO_EXECUTION_STEP_MS);
      expect(await c.svc.advance(c.job())).toBe(false);
    },
  );

  async function complete(c: ReturnType<typeof fixture>) {
    while (c.order.status !== OrderStatus.COMPLETED) {
      const record = readDraftConfig(c.order.requestConfig).demoExecution!;
      vi.setSystemTime(new Date(record.nextTransitionAt!));
      expect(await c.svc.advance(c.job())).toBe(true);
    }
    const record = readDraftConfig(c.order.requestConfig).demoExecution!;
    expect(c.order.closedAt).toBeNull();
    expect(await c.svc.advance(c.job())).toBe(false);
    vi.setSystemTime(new Date(record.nextTransitionAt!));
  }

  it.each([
    'missing stage',
    'foreign actor',
    'wrong version',
    'missing inspection',
    'wrong completion time',
    'wrong storage milestone',
    'real warehouse',
    'legacy completed',
  ])('does not close a completed order with %s', async (problem) => {
    const c = fixture(true, true);
    await complete(c);
    const evidence = structuredClone(c.history());
    const record = c.order.requestConfig.demoExecution;
    switch (problem) {
      case 'missing stage':
        evidence.shift();
        break;
      case 'foreign actor':
        evidence[0].changedBy = customerId;
        break;
      case 'wrong version':
        evidence[1].orderVersion++;
        break;
      case 'missing inspection':
        evidence[2].toStatus = OrderStatus.COMPLETED;
        break;
      case 'wrong completion time':
        evidence.at(-1)!.changedAt = initial;
        break;
      case 'wrong storage milestone':
        record.storageSimulatedCompletedAt = initial.toISOString();
        break;
      case 'real warehouse':
        Object.assign(c.order, { warehouseId: id });
        break;
      case 'legacy completed':
        record.nextTransitionAt = null;
        break;
    }
    c.historyRepo.find.mockResolvedValueOnce(evidence);
    c.orders.update.mockClear();
    c.auditInsert.mockClear();
    expect(await c.svc.advance(c.job())).toBe(false);
    expect(c.order.status).toBe(OrderStatus.COMPLETED);
    expect(c.order.closedAt).toBeNull();
    expect(c.orders.update).not.toHaveBeenCalled();
    expect(c.auditInsert).not.toHaveBeenCalled();
  });

  it('rolls back closure on audit failure and can retry once', async () => {
    const c = fixture();
    await complete(c);
    const job = c.job();
    c.auditInsert.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(c.svc.advance(job)).rejects.toThrow('audit unavailable');
    expect(c.order.status).toBe(OrderStatus.COMPLETED);
    expect(c.order.closedAt).toBeNull();
    expect(c.history()).toHaveLength(3);
    expect(await c.svc.advance(job)).toBe(true);
    expect(c.order.status).toBe(OrderStatus.CLOSED);
    expect(await c.svc.advance(job)).toBe(false);
    expect(c.history()).toHaveLength(4);
  });

  it('accepts legacy completed records without re-enrolling them, and rejects invalid closed markers', async () => {
    const c = fixture();
    await complete(c);
    const record = c.order.requestConfig.demoExecution;
    expect(
      demoExecutionSchema.safeParse({ ...record, nextTransitionAt: null })
        .success,
    ).toBe(true);
    expect(
      demoExecutionSchema.safeParse({
        ...record,
        status: OrderStatus.CLOSED,
        nextTransitionAt: null,
      }).success,
    ).toBe(false);
    expect(
      demoExecutionSchema.safeParse({
        ...record,
        closureEvaluatedAt: initial.toISOString(),
      }).success,
    ).toBe(false);
  });

  it('processes only demo-marked orders and refuses real resource or state changes', async () => {
    vi.setSystemTime(new Date(initial.getTime() + DEMO_EXECUTION_STEP_MS));
    for (const override of [
      { requestConfig: { schema_version: 1 } },
      { warehouseId: id },
      { acceptedQuoteId: id },
      { status: OrderStatus.CANCELLED },
      { version: 8 },
      { storageCompletedBy: customerId },
      { completedAt: initial },
    ]) {
      const c = fixture();
      Object.assign(c.order, override);
      expect(await c.svc.advance(c.job())).toBe(false);
      expect(c.orders.update).not.toHaveBeenCalled();
      expect(c.auditInsert).not.toHaveBeenCalled();
    }
  });

  it('does not mutate orders even after downtime until each individual step is processed', async () => {
    const c = fixture(true);
    vi.setSystemTime(
      new Date(initial.getTime() + 100 * DEMO_EXECUTION_STEP_MS),
    );
    expect(await c.svc.advance(c.job())).toBe(true);
    expect(c.order.status).toBe(OrderStatus.SCHEDULED);
    expect(await c.svc.advance(c.job())).toBe(false);
  });

  it('never runs when disabled or in production', async () => {
    for (const c of [
      fixture(false, false, false),
      fixture(false, false, true, 'production'),
    ]) {
      expect(await c.svc.listReady()).toEqual([]);
      expect(await c.svc.advance(c.job())).toBe(false);
      expect(c.source.getRepository).not.toHaveBeenCalled();
      expect(c.source.transaction).not.toHaveBeenCalled();
    }
  });

  it('locks order and writes state, history and audit in one transaction; a failed audit rolls back', async () => {
    const c = fixture();
    vi.setSystemTime(new Date(initial.getTime() + DEMO_EXECUTION_STEP_MS));
    c.auditInsert.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(c.svc.advance(c.job())).rejects.toThrow('audit unavailable');
    expect(c.order.status).toBe(OrderStatus.CONFIRMED);
    expect(c.history()).toEqual([]);
    expect(c.orders.findOne).toHaveBeenCalledWith({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(await c.svc.advance(c.job())).toBe(true);
    expect(c.history()).toHaveLength(1);
  });

  it('derives the required return stage from the accepted service and not from live Catalog', () => {
    for (const [serviceSlug, rental, expected] of [
      ['furniture-moving', undefined, false],
      ['box-rental', undefined, true],
      ['box-rental-moving', undefined, true],
      ['full-moving', {}, true],
      ['full-moving', null, false],
    ]) {
      expect(
        demoExecutionScope(
          { serviceSlug, rental, storage: {} } as CustomerQuoteOrderFacts,
          'DEVELOPMENT_SIMULATED',
        ),
      ).toEqual({
        source: 'DEVELOPMENT_SIMULATED',
        requiresReturnInspection: expected,
        storageRequested: true,
      });
    }
  });
});
