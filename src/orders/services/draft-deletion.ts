import { HttpStatus } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { versionConflict } from './draft-update.js';
import type {
  DraftAuditReference,
  OrderDraftDeletionPort,
} from './order-draft-deletion.port.js';

function protectedDraft(): BusinessException {
  return new BusinessException(
    'DRAFT_HAS_PROTECTED_REFERENCES',
    'This draft has protected records and cannot be deleted.',
    HttpStatus.CONFLICT,
  );
}

/** Minimal audit metadata, never raw request_config or address details. */
export function draftAuditReference(order: OrderEntity): DraftAuditReference {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    serviceId: order.serviceId,
    packageId: order.packageId,
    status: order.status,
    version: order.version,
  };
}

function isForeignKeyViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver: unknown = error.driverError;
  return (
    typeof driver === 'object' &&
    driver !== null &&
    'code' in driver &&
    driver.code === '23503'
  );
}

/**
 * Called only with the locked, authorized draft and checked expectedVersion.
 * Check historical evidence and other modules before removing draft-owned rows.
 */
export async function assertDraftDiscardable(
  manager: EntityManager,
  order: OrderEntity,
  protection: OrderDraftDeletionPort,
): Promise<void> {
  // A malformed DRAFT with evidence of a past lifecycle is not "unused".
  // A warehouse assignment is conservatively blocked pending the agreed
  // workflow/warehouse policy. A selected service or package is NOT a blocker.
  if (
    order.acceptedQuoteId != null ||
    order.warehouseId != null ||
    order.confirmedAt != null ||
    order.completedAt != null ||
    order.closedAt != null ||
    order.cancelledAt != null ||
    order.storageCompletedAt != null ||
    order.storageCompletedBy != null
  )
    throw protectedDraft();

  const hasHistory = await manager
    .getRepository(OrderStatusHistoryEntity)
    .existsBy({ orderId: order.id });
  if (hasHistory) throw protectedDraft();

  await protection.assertNoProtectedReferences(order.id, manager);
}

/**
 * Delete only the four draft-owned child tables and then the locked parent.
 * Never delete address-book records, external relationships, status history,
 * audit, idempotency, or operational/financial rows.
 */
export async function deleteDraftAggregate(
  manager: EntityManager,
  order: OrderEntity,
  expectedVersion: number,
): Promise<void> {
  try {
    await manager.getRepository(OrderStopEntity).delete({ orderId: order.id });
    await manager
      .getRepository(OrderBoxDetailsEntity)
      .delete({ orderId: order.id });
    await manager
      .getRepository(OrderPropertyDetailsEntity)
      .delete({ orderId: order.id });
    await manager
      .getRepository(OrderTransportDetailsEntity)
      .delete({ orderId: order.id });

    const result = await manager.getRepository(OrderEntity).delete({
      id: order.id,
      customerId: order.customerId,
      status: OrderStatus.DRAFT,
      version: expectedVersion,
    });
    if (result.affected !== 1) throw versionConflict();
  } catch (error) {
    // Restrictive FK is a final guard against missed or concurrent references.
    // Throwing aborts the transaction, including all earlier child deletions.
    if (isForeignKeyViolation(error)) throw protectedDraft();
    throw error;
  }
}
