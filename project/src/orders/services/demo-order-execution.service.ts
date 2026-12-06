import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DataSource, In, IsNull, MoreThan, Not, Raw } from 'typeorm';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { readDraftConfig } from './draft-request-config.js';
import {
  demoExecutionStatuses,
  hasDemoCompletionEvidence,
  DEMO_EXECUTION_STEP_MS,
  nextDemoExecution,
} from './demo-order-execution.js';
import {
  ORDER_AUDIT_PORT,
  draftAuditReference,
  type OrderAuditPort,
} from './order-audit.port.js';

export type DemoExecutionJob = Pick<OrderEntity, 'id' | 'version'>;

/** Orders-owned state mutation, reachable only by the internal demo worker. */
@Injectable()
export class DemoOrderExecutionService {
  constructor(
    private readonly source: DataSource,
    private readonly demo: DemoCustomerFlowPolicy,
    @Inject(ORDER_AUDIT_PORT) private readonly audit: OrderAuditPort,
  ) {}

  async listReady(afterId?: string): Promise<DemoExecutionJob[]> {
    if (!this.demo.isEnabled()) return [];
    return this.source.getRepository(OrderEntity).find({
      where: {
        status: In([...demoExecutionStatuses]),
        warehouseId: IsNull(),
        acceptedQuoteId: Not(IsNull()),
        requestConfig: Raw(
          (alias) =>
            `${alias} -> 'demoExecution' ->> 'source' = 'DEVELOPMENT_SIMULATED' AND ${alias} -> 'demoExecution' ->> 'nextTransitionAt' <= :demoCutoff`,
          { demoCutoff: new Date().toISOString() },
        ),
        ...(afterId ? { id: MoreThan(afterId) } : {}),
      },
      select: { id: true, version: true },
      order: { id: 'ASC' },
      take: 20,
    });
  }

  async advance(job: DemoExecutionJob): Promise<boolean> {
    if (!this.demo.isEnabled()) return false;
    return this.source.transaction(async (manager) => {
      if (!this.demo.isEnabled()) return false;
      const orders = manager.getRepository(OrderEntity);
      const order = await orders.findOne({
        where: { id: job.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !order ||
        order.version !== job.version ||
        !order.acceptedQuoteId ||
        !order.confirmedAt ||
        order.warehouseId !== null ||
        order.storageCompletedAt !== null ||
        order.storageCompletedBy !== null ||
        (order.status === OrderStatus.COMPLETED
          ? order.completedAt === null
          : order.completedAt !== null) ||
        order.closedAt !== null ||
        order.cancelledAt !== null
      )
        return false;
      const config = readDraftConfig(order.requestConfig);
      const record = config.demoExecution;
      if (
        !record ||
        record.quoteId !== order.acceptedQuoteId ||
        record.status !== order.status ||
        record.orderVersion !== order.version
      )
        return false;
      const now = new Date();
      const next = nextDemoExecution(record, now);
      if (!next) return false;
      const history = manager.getRepository(OrderStatusHistoryEntity);
      if (next.status === OrderStatus.CLOSED) {
        // Only newly scheduled demo completion records reach this path.
        // Require the complete versioned simulated route, not real settlement.
        if (
          !order.completedAt ||
          now.getTime() < order.completedAt.getTime() + DEMO_EXECUTION_STEP_MS
        )
          return false;
        const count = record.requiresReturnInspection ? 4 : 3;
        const evidence = await history.find({
          where: {
            orderId: order.id,
            orderVersion: In(
              Array.from(
                { length: count },
                (_, i) => order.version - count + i + 1,
              ),
            ),
          },
          order: { orderVersion: 'ASC' },
        });
        if (!hasDemoCompletionEvidence(order, record, evidence)) return false;
      }
      const updated = await orders.update(
        {
          id: order.id,
          status: order.status,
          version: order.version,
          acceptedQuoteId: record.quoteId,
        },
        {
          status: next.status,
          version: next.orderVersion,
          requestConfig: { ...config, demoExecution: next },
          ...(next.status === OrderStatus.COMPLETED
            ? { completedAt: now }
            : {}),
          ...(next.status === OrderStatus.CLOSED ? { closedAt: now } : {}),
        },
      );
      if (updated.affected !== 1) return false;
      await history.insert({
        orderId: order.id,
        fromStatus: order.status,
        toStatus: next.status,
        orderVersion: next.orderVersion,
        changedAt: now,
        actorType: WorkflowActorType.SYSTEM,
        changedBy: null,
        actionCode:
          next.status === OrderStatus.CLOSED
            ? 'DEMO_COMPLETION_EVALUATED'
            : 'DEMO_EXECUTION_ADVANCED',
        reason: 'DEVELOPMENT_SIMULATED',
      });
      await this.audit.appendDraftAudit(
        {
          action: 'ORDER_DEMO_EXECUTION_ADVANCED',
          operationId: randomUUID(),
          before: draftAuditReference(order),
          after: {
            ...draftAuditReference(order),
            status: next.status,
            version: next.orderVersion,
            executionSource: 'DEVELOPMENT_SIMULATED',
            ...(next.closureEvaluatedAt
              ? { closureEvaluatedAt: next.closureEvaluatedAt }
              : {}),
            ...(next.storageSimulatedCompletedAt
              ? {
                  storageSimulatedCompletedAt: next.storageSimulatedCompletedAt,
                }
              : {}),
          },
        },
        manager,
      );
      return true;
    });
  }
}
