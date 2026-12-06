import type { EntityManager } from 'typeorm';

import {
  CustomerTimelineEventType,
  type CustomerTimelineEventDto,
} from '../dto/customer-timeline-response.dto.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';

/**
 * Read only after the caller establishes customer ownership, within the same
 * transaction as the parent. Initial DRAFT creation is not a history row.
 * Status-based milestones come from persisted transitions; actual storage
 * completion is a separate, non-status milestone. Do not synthesize missing
 * transitions from the current status or fill gaps in optimistic versions.
 */
export async function readCustomerTimeline(
  manager: EntityManager,
  order: Pick<OrderEntity, 'id' | 'createdAt' | 'storageCompletedAt'>,
  simulatedStorageCompletedAt?: string,
): Promise<CustomerTimelineEventDto[]> {
  const history = await manager.getRepository(OrderStatusHistoryEntity).find({
    where: { orderId: order.id },
    select: {
      fromStatus: true,
      toStatus: true,
      changedAt: true,
      orderVersion: true,
    },
    order: { changedAt: 'ASC', orderVersion: 'ASC' },
  });
  const events: CustomerTimelineEventDto[] = [
    {
      eventType: CustomerTimelineEventType.ORDER_CREATED,
      occurredAt: order.createdAt.toISOString(),
      status: OrderStatus.DRAFT,
    },
    ...history.map((row) => ({
      eventType: CustomerTimelineEventType.STATUS_CHANGED,
      occurredAt: row.changedAt.toISOString(),
      fromStatus: row.fromStatus,
      status: row.toStatus,
    })),
  ];
  if (order.storageCompletedAt) {
    events.push({
      eventType: CustomerTimelineEventType.STORAGE_COMPLETED,
      occurredAt: order.storageCompletedAt.toISOString(),
    });
  }

  // In the isolated demo, emit the simulated prerequisite immediately before
  // its persisted COMPLETED transition, not as an invented staff event.
  if (!order.storageCompletedAt && simulatedStorageCompletedAt) {
    const completed = events.findIndex(
      (event) =>
        event.status === OrderStatus.COMPLETED &&
        event.occurredAt === simulatedStorageCompletedAt,
    );
    if (completed >= 0)
      events.splice(completed, 0, {
        eventType: CustomerTimelineEventType.STORAGE_COMPLETED,
        occurredAt: simulatedStorageCompletedAt,
      });
  }

  // Stable sort keeps creation first, version-ordered transitions next,
  // and storage completion last when timestamps coincide.
  return events.sort(
    (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt),
  );
}
