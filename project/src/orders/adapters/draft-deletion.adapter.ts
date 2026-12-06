import { HttpStatus, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { OrderDraftDeletionPort } from '../services/order-draft-deletion.port.js';

// Direct order references in the ERD. Their tables may not yet be deployed.
// Indirect references (assessment/task, allocations, etc.) are protected by
// the restrictive FK chain. Never query or delete another module's children.
const protectedTables = [
  'quotes',
  'order_tasks',
  'box_reservations',
  'financial_corrections',
  'operational_issues',
  'invoices',
  'payments',
  'deposit_settlements',
  'deposit_transactions',
] as const;

function protectedDraft(): BusinessException {
  return new BusinessException(
    'DRAFT_HAS_PROTECTED_REFERENCES',
    'This draft has protected records and cannot be deleted.',
    HttpStatus.CONFLICT,
  );
}

@Injectable()
export class OrdersDraftDeletionAdapter implements OrderDraftDeletionPort {
  async assertNoProtectedReferences(
    orderId: string,
    manager: EntityManager,
  ): Promise<void> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active order transaction is required');
    // Reject unsafe foreign-key actions rather than allowing an unnoticed
    // cascade or SET NULL to erase operational references.
    const [{ unsafe }]: { unsafe: boolean }[] = await manager.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_constraint WHERE contype = 'f'
        AND confrelid = ANY(ARRAY[
          to_regclass('public.orders'), to_regclass('public.order_stops'),
          to_regclass('public.order_box_details'), to_regclass('public.order_property_details'),
          to_regclass('public.order_transport_details')
        ])
        AND (confdeltype NOT IN ('a', 'r') OR condeferrable)
      ) AS unsafe
    `);
    if (unsafe) throw protectedDraft();

    const tables: { name: string }[] = await manager.query(
      `SELECT name FROM unnest($1::text[]) AS names(name)
       WHERE to_regclass('public.' || name) IS NOT NULL`,
      [protectedTables],
    );
    const present = new Set(tables.map(({ name }) => name));
    for (const table of protectedTables) {
      if (!present.has(table)) continue;
      // Identifier comes only from the constant allowlist, not a request.
      // A future incompatible schema fails closed; coordinate with its owner.
      const [{ referenced }]: { referenced: boolean }[] = await manager.query(
        `SELECT EXISTS(SELECT 1 FROM public."${table}" WHERE order_id = $1) AS referenced`,
        [orderId],
      );
      if (referenced) throw protectedDraft();
    }
    // Parent is already write-locked. Restrictive foreign keys also reject
    // any new or missed reference on DELETE and roll the whole command back.
    // Any future non-FK reference writer must participate in this lock protocol.
  }
}
