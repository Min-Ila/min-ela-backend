import type { EntityManager } from 'typeorm';
import { PermissionRegistry } from '../../permissions/permission-registry.js';

/** Independent customer permission, granted OWN by the RBAC migration. */
export const ORDER_DRAFT_DELETE_PERMISSION =
  PermissionRegistry.ORDERS_DRAFT_DELETE.code;

/** Local consumer integration boundary. No permissive placeholder provider. */
export const ORDER_DRAFT_DELETION_PORT = Symbol('ORDER_DRAFT_DELETION_PORT');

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
}
