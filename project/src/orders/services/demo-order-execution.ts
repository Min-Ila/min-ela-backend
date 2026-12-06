import { z } from 'zod';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import type { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import type { CustomerQuoteOrderFacts } from './order-quote-reader.types.js';

/** Pacing of an isolated development demonstration, not actual appointment time. */
export const DEMO_EXECUTION_STEP_MS = 15_000;
export const DEMO_EXECUTION_POLL_MS = 3_000;

export const demoExecutionStatuses = [
  OrderStatus.CONFIRMED,
  OrderStatus.SCHEDULED,
  OrderStatus.IN_PROGRESS,
  OrderStatus.RETURN_INSPECTION,
  OrderStatus.COMPLETED,
] as const;

export type DemoExecutionStatus =
  (typeof demoExecutionStatuses)[number] | OrderStatus.CLOSED;
export const demoExecutionSchema = z
  .strictObject({
    source: z.literal('DEVELOPMENT_SIMULATED'),
    quoteId: z.uuid(),
    status: z.enum([...demoExecutionStatuses, OrderStatus.CLOSED]),
    orderVersion: z.int().positive().max(2147483647),
    requiresReturnInspection: z.boolean(),
    storageRequested: z.boolean(),
    nextTransitionAt: z.iso.datetime().nullable(),
    storageSimulatedCompletedAt: z.iso.datetime().optional(),
    closureEvaluatedAt: z.iso.datetime().optional(),
  })
  .refine(
    (record) =>
      (record.status === OrderStatus.CLOSED
        ? record.nextTransitionAt === null &&
          record.closureEvaluatedAt !== undefined
        : record.closureEvaluatedAt === undefined &&
          (record.status === OrderStatus.COMPLETED ||
            record.nextTransitionAt !== null)) &&
      (record.storageSimulatedCompletedAt !== undefined) ===
        (record.storageRequested &&
          (record.status === OrderStatus.COMPLETED ||
            record.status === OrderStatus.CLOSED)) &&
      (record.closureEvaluatedAt === undefined ||
        record.storageSimulatedCompletedAt === undefined ||
        Date.parse(record.closureEvaluatedAt) >=
          Date.parse(record.storageSimulatedCompletedAt)) &&
      (record.status !== OrderStatus.RETURN_INSPECTION ||
        record.requiresReturnInspection),
  );

export type DemoExecution = z.infer<typeof demoExecutionSchema>;

export interface DemoExecutionScope {
  readonly source: 'DEVELOPMENT_SIMULATED';
  readonly requiresReturnInspection: boolean;
  readonly storageRequested: boolean;
}

export function demoExecutionScope(
  order: CustomerQuoteOrderFacts,
  source: 'DEVELOPMENT_SIMULATED',
): DemoExecutionScope {
  return {
    source,
    requiresReturnInspection:
      order.serviceSlug === 'box-rental' ||
      order.serviceSlug === 'box-rental-moving' ||
      (order.serviceSlug === 'full-moving' && order.rental !== null),
    storageRequested: order.storage !== undefined,
  };
}

function nextAt(now: Date, steps = 1) {
  return new Date(now.getTime() + DEMO_EXECUTION_STEP_MS * steps).toISOString();
}

export function startDemoExecution(
  scope: DemoExecutionScope,
  quoteId: string,
  orderVersion: number,
  now: Date,
): DemoExecution {
  return demoExecutionSchema.parse({
    ...scope,
    quoteId,
    status: OrderStatus.CONFIRMED,
    orderVersion,
    nextTransitionAt: nextAt(now),
  });
}

/** A single forward step; never skips stages after a process restart.
 * Storage is represented only as simulated completion inside the private
 * record. The actual Operations-attributed storage fields stay untouched.
 */
export function nextDemoExecution(
  record: DemoExecution,
  now: Date,
): DemoExecution | null {
  if (
    !record.nextTransitionAt ||
    Date.parse(record.nextTransitionAt) > now.getTime() ||
    record.orderVersion >= 2147483647
  )
    return null;
  let status: DemoExecutionStatus;
  switch (record.status) {
    case OrderStatus.CONFIRMED:
      status = OrderStatus.SCHEDULED;
      break;
    case OrderStatus.SCHEDULED:
      status = OrderStatus.IN_PROGRESS;
      break;
    case OrderStatus.IN_PROGRESS:
      status = record.requiresReturnInspection
        ? OrderStatus.RETURN_INSPECTION
        : OrderStatus.COMPLETED;
      break;
    case OrderStatus.RETURN_INSPECTION:
      status = OrderStatus.COMPLETED;
      break;
    case OrderStatus.COMPLETED:
      status = OrderStatus.CLOSED;
      break;
    default:
      return null;
  }
  const lastExecutionStage =
    status === OrderStatus.RETURN_INSPECTION ||
    (status === OrderStatus.IN_PROGRESS && !record.requiresReturnInspection);
  return demoExecutionSchema.parse({
    ...record,
    status,
    orderVersion: record.orderVersion + 1,
    nextTransitionAt:
      status === OrderStatus.CLOSED
        ? null
        : nextAt(now, lastExecutionStage && record.storageRequested ? 2 : 1),
    ...(status === OrderStatus.COMPLETED && record.storageRequested
      ? { storageSimulatedCompletedAt: now.toISOString() }
      : {}),
    ...(status === OrderStatus.CLOSED
      ? { closureEvaluatedAt: now.toISOString() }
      : {}),
  });
}

/** Evaluate the persisted simulated route before closing. Do not infer
 * completion from elapsed time or a single status flag. This cannot establish
 * actual operational or financial settlement.
 */
export function hasDemoCompletionEvidence(
  order: Pick<OrderEntity, 'id' | 'confirmedAt' | 'completedAt' | 'version'>,
  record: DemoExecution,
  history: readonly OrderStatusHistoryEntity[],
): boolean {
  const route = [
    OrderStatus.CONFIRMED,
    OrderStatus.SCHEDULED,
    OrderStatus.IN_PROGRESS,
    ...(record.requiresReturnInspection ? [OrderStatus.RETURN_INSPECTION] : []),
    OrderStatus.COMPLETED,
  ];
  if (
    record.status !== OrderStatus.COMPLETED ||
    !order.confirmedAt ||
    !order.completedAt ||
    (record.storageRequested &&
      record.storageSimulatedCompletedAt !== order.completedAt.toISOString()) ||
    history.length !== route.length - 1
  )
    return false;
  let priorAt = order.confirmedAt.getTime();
  const startVersion = order.version - history.length;
  for (const [i, row] of history.entries()) {
    const changedAt = row.changedAt.getTime();
    const minDelay =
      row.toStatus === OrderStatus.COMPLETED && record.storageRequested
        ? 2 * DEMO_EXECUTION_STEP_MS
        : DEMO_EXECUTION_STEP_MS;
    if (
      row.orderId !== order.id ||
      row.orderVersion !== startVersion + i + 1 ||
      row.fromStatus !== route[i] ||
      row.toStatus !== route[i + 1] ||
      row.actorType !== WorkflowActorType.SYSTEM ||
      row.changedBy !== null ||
      row.actionCode !== 'DEMO_EXECUTION_ADVANCED' ||
      row.reason !== 'DEVELOPMENT_SIMULATED' ||
      !Number.isFinite(changedAt) ||
      changedAt < priorAt + minDelay
    )
      return false;
    priorAt = changedAt;
  }
  return priorAt === order.completedAt.getTime();
}

/** Read-only demo milestone; never writes the actual staff-completion fields. */
export function demoStorageMilestone(
  order: Pick<
    OrderEntity,
    'status' | 'version' | 'acceptedQuoteId' | 'completedAt' | 'closedAt'
  >,
  record: DemoExecution | undefined,
  enabled: boolean,
): string | undefined {
  if (
    enabled &&
    record &&
    (record.status === OrderStatus.COMPLETED ||
      (record.status === OrderStatus.CLOSED &&
        record.closureEvaluatedAt === order.closedAt?.toISOString())) &&
    order.status === record.status &&
    record.orderVersion === order.version &&
    record.quoteId === order.acceptedQuoteId &&
    record.storageSimulatedCompletedAt === order.completedAt?.toISOString()
  )
    return record.storageSimulatedCompletedAt;
  return undefined;
}
