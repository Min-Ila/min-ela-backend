import type { EntityManager } from 'typeorm';

export async function lockAdminEligibility(
  manager: EntityManager,
): Promise<void> {
  if (!manager.queryRunner?.isTransactionActive)
    throw new Error('Admin eligibility requires an active transaction');
  await manager.query('SELECT pg_advisory_xact_lock(1296387137, 1)');
}
