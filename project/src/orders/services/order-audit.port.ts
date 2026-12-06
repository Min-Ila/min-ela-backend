import type { EntityManager } from 'typeorm';
import type { OrderEntity } from '../entities/order.entity.js';
import type { OrderStatus } from '../enums/order-status.enum.js';

export const ORDER_AUDIT_PORT = Symbol('ORDER_AUDIT_PORT');

/** Only non-sensitive order identifiers, state and revision metadata. */
export type DraftAuditReference = Pick<
  OrderEntity,
  'id' | 'orderNumber' | 'serviceId' | 'packageId' | 'status' | 'version'
>;

export function draftAuditReference(
  order: DraftAuditReference,
): DraftAuditReference {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    serviceId: order.serviceId,
    packageId: order.packageId,
    status: order.status,
    version: order.version,
  };
}

type DraftAuditContext = { actorId: string; requestId: string };
export type DraftAuditEvent =
  | (DraftAuditContext &
      (
        | { action: 'DRAFT_CREATED'; before: null; after: DraftAuditReference }
        | {
            action: 'DRAFT_UPDATED';
            before: DraftAuditReference;
            after: DraftAuditReference;
          }
        | { action: 'DRAFT_DELETED'; before: DraftAuditReference; after: null }
        | {
            action: 'ORDER_QUOTE_ISSUED';
            before: DraftAuditReference & { status: OrderStatus.DRAFT };
            after: DraftAuditReference & {
              status: OrderStatus.AWAITING_APPROVAL;
            };
          }
        | {
            action: 'ORDER_ASSESSMENT_REQUESTED';
            before: DraftAuditReference & { status: OrderStatus.DRAFT };
            after: DraftAuditReference & {
              status: OrderStatus.AWAITING_INSPECTION;
            };
          }
        | {
            action: 'ORDER_CONFIRMED';
            before: DraftAuditReference & {
              status: OrderStatus.AWAITING_APPROVAL;
            };
            after: DraftAuditReference & { status: OrderStatus.CONFIRMED };
          }
        | {
            action: 'ORDER_RECOVERED_FOR_RESCHEDULING';
            before: DraftAuditReference & {
              status: OrderStatus.AWAITING_APPROVAL;
            };
            after: DraftAuditReference & { status: OrderStatus.DRAFT };
          }
        | {
            action: 'DRAFT_RESTARTED';
            before: DraftAuditReference;
            after: DraftAuditReference;
          }
      ))
  | {
      action: 'ORDER_DEMO_EXECUTION_ADVANCED';
      operationId: string;
      before: DraftAuditReference;
      after: DraftAuditReference & {
        executionSource: 'DEVELOPMENT_SIMULATED';
        storageSimulatedCompletedAt?: string;
        closureEvaluatedAt?: string;
      };
    }
  | {
      action: 'ORDER_ASSESSMENT_QUOTE_ISSUED';
      operationId: string;
      before: DraftAuditReference & {
        status: OrderStatus.AWAITING_INSPECTION;
      };
      after: DraftAuditReference & {
        status: OrderStatus.AWAITING_APPROVAL;
        approvedTripCount: number;
        assessmentSource: 'DEVELOPMENT_SIMULATED';
      };
    };

export interface OrderAuditPort {
  /** Append in the caller's mutation transaction; failures must propagate. */
  appendDraftAudit(
    event: DraftAuditEvent,
    manager: EntityManager,
  ): Promise<void>;
}
