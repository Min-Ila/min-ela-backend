import { z } from 'zod';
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
] as const;

export type DemoExecutionStatus =
  (typeof demoExecutionStatuses)[number] | OrderStatus.COMPLETED;
export const demoExecutionSchema = z
  .strictObject({
    source: z.literal('DEVELOPMENT_SIMULATED'),
    quoteId: z.uuid(),
    status: z.enum([...demoExecutionStatuses, OrderStatus.COMPLETED]),
    orderVersion: z.int().positive().max(2147483647),
    requiresReturnInspection: z.boolean(),
    storageRequested: z.boolean(),
    nextTransitionAt: z.iso.datetime().nullable(),
    storageSimulatedCompletedAt: z.iso.datetime().optional(),
  })
  .refine(
    (record) =>
      (record.status === OrderStatus.COMPLETED
        ? record.nextTransitionAt === null
        : record.nextTransitionAt !== null) &&
      (record.storageSimulatedCompletedAt !== undefined
        ? record.storageRequested && record.status === OrderStatus.COMPLETED
        : !(
            record.storageRequested && record.status === OrderStatus.COMPLETED
          )) &&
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
      status === OrderStatus.COMPLETED
        ? null
        : nextAt(now, lastExecutionStage && record.storageRequested ? 2 : 1),
    ...(status === OrderStatus.COMPLETED && record.storageRequested
      ? { storageSimulatedCompletedAt: now.toISOString() }
      : {}),
  });
}

/** Read-only demo milestone; never writes the actual staff-completion fields. */
export function demoStorageMilestone(
  order: Pick<
    OrderEntity,
    'status' | 'version' | 'acceptedQuoteId' | 'completedAt'
  >,
  record: DemoExecution | undefined,
  enabled: boolean,
): string | undefined {
  if (
    enabled &&
    record?.status === OrderStatus.COMPLETED &&
    order.status === OrderStatus.COMPLETED &&
    record.orderVersion === order.version &&
    record.quoteId === order.acceptedQuoteId &&
    record.storageSimulatedCompletedAt === order.completedAt?.toISOString()
  )
    return record.storageSimulatedCompletedAt;
  return undefined;
}
