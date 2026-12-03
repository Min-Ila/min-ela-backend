import type { EntityManager } from 'typeorm';
import type { OrderStatus } from '../enums/order-status.enum.js';

/** Independent customer permission; RBAC owner must register and grant OWN. */
export const ORDER_DRAFT_DELETE_PERMISSION = 'orders.draft.delete' as const;

/** Local consumer integration boundary. No permissive placeholder provider. */
export const ORDER_DRAFT_DELETION_PORT = Symbol('ORDER_DRAFT_DELETION_PORT');

export interface DraftAuditReference {
  id: string;
  orderNumber: string;
  serviceId: number;
  packageId: number | null;
  status: OrderStatus;
  version: number;
}

export type DraftDeletionAuditEvent =
  | {
      action: 'DRAFT_DELETED';
      actorId: string;
      before: DraftAuditReference;
      after: null;
    }
  | {
      action: 'DRAFT_RESTARTED';
      actorId: string;
      before: DraftAuditReference;
      after: DraftAuditReference;
    };

export interface OrderDraftDeletionPort {
  /**
   * Check all protected references owned by other modules, including any
   * offered quote (not just the accepted quote), tasks/assessments, inventory
   * reservations, operational and financial records. The order row is already
   * locked. Use the same transaction and authoritative module contracts.
   * Throw a safe 409 if any protected reference exists. Never delete or
   * cancel another module's data here. Restrictive FKs are still mandatory.
   * Check non-FK references whose owner defines them as deletion blockers;
   * append-only audit evidence is retained, not treated as an order FK.
   */
  assertNoProtectedReferences(
    orderId: string,
    manager: EntityManager,
  ): Promise<void>;

  /**
   * Record a redacted append-only audit event using the same transaction.
   * The Audit adapter owns action codes, context/request ID and persistence;
   * entity_id is a textual reference, so deletion preserves the audit.
   * No snapshot, notes, contacts, tokens or other raw personal data.
   * Throw if the audit write fails so the entire operation rolls back.
   */
  appendDraftDeletionAudit(
    event: DraftDeletionAuditEvent,
    manager: EntityManager,
  ): Promise<void>;
}
