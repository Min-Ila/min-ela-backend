import type { DataSource } from 'typeorm';
import { migrationIdentity } from './migration-identity.js';

/**
 * Operator-facing schema state. The public readiness response stays a generic
 * 503 NOT_READY; this classification is only logged by the readiness probe.
 */
export type SchemaReadiness =
  /** Every source migration is recorded and the served objects exist. */
  | 'CURRENT'
  /** No migration ledger or an empty one: a fresh database. */
  | 'EMPTY'
  /** A prefix of the known ledger is recorded: pending migrations remain. */
  | 'BEHIND'
  /** Unknown, mismatched, duplicate or extra entries, or missing objects. */
  | 'INCOMPATIBLE';

/**
 * Bounded, read-only check. It never runs or records migrations and never
 * synchronizes the schema. Errors propagate so the caller can classify the
 * database as unavailable.
 */
export async function inspectSchemaReadiness(
  database: DataSource,
): Promise<SchemaReadiness> {
  if (!database.migrations.length) return 'INCOMPATIBLE';
  const expected = new Map(
    database.migrations
      .map(migrationIdentity)
      .map(({ name, timestamp }) => [name, String(timestamp)]),
  );
  if (expected.size !== database.migrations.length) return 'INCOMPATIBLE';
  return database.transaction(async (manager) => {
    await manager.query('SET TRANSACTION READ ONLY');
    await manager.query("SET LOCAL statement_timeout = '750ms'");
    const [schema]: { ledger: boolean; served: boolean }[] =
      await manager.query(`
      SELECT to_regclass('public.migrations') IS NOT NULL AS ledger,
        to_regclass('public.quotes') IS NOT NULL
        AND to_regclass('public.auth_sessions') IS NOT NULL
        AND to_regclass('public.idx_idempotency_expiration') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = to_regclass('public.files')
            AND conname = 'chk_files_provider_evidence' AND convalidated
        ) AS served
    `);
    if (!schema.ledger) return 'EMPTY';
    const actual: { name: string; timestamp: string }[] = await manager.query(
      'SELECT name, timestamp::text FROM public.migrations LIMIT $1',
      [expected.size + 1],
    );
    if (
      actual.length > expected.size ||
      new Set(actual.map(({ name }) => name)).size !== actual.length ||
      actual.some(({ name, timestamp }) => expected.get(name) !== timestamp)
    )
      return 'INCOMPATIBLE';
    if (!actual.length) return 'EMPTY';
    // Applied entries must be the oldest known entries, in source order.
    const ordered = [...expected.values()].sort();
    const applied = actual.map(({ timestamp }) => timestamp).sort();
    if (applied.some((timestamp, index) => ordered[index] !== timestamp))
      return 'INCOMPATIBLE';
    if (actual.length < expected.size) return 'BEHIND';
    return schema.served ? 'CURRENT' : 'INCOMPATIBLE';
  });
}

export async function hasCompatibleSchema(database: DataSource) {
  if (!database.isInitialized) return false;
  return (await inspectSchemaReadiness(database)) === 'CURRENT';
}
