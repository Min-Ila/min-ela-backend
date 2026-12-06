import type { DataSource } from 'typeorm';
import { migrationIdentity } from './migration-identity.js';

export async function hasCompatibleSchema(database: DataSource) {
  if (!database.isInitialized || !database.migrations.length) return false;
  const expected = new Map(
    database.migrations
      .map(migrationIdentity)
      .map(({ name, timestamp }) => [name, String(timestamp)]),
  );
  if (expected.size !== database.migrations.length) return false;
  return database.transaction(async (manager) => {
    await manager.query('SET TRANSACTION READ ONLY');
    await manager.query("SET LOCAL statement_timeout = '750ms'");
    const [schema]: { served: boolean }[] = await manager.query(`
      SELECT to_regclass('public.quotes') IS NOT NULL
        AND to_regclass('public.auth_sessions') IS NOT NULL
        AND to_regclass('public.idx_idempotency_expiration') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = to_regclass('public.files')
            AND conname = 'chk_files_provider_evidence' AND convalidated
        ) AS served
    `);
    if (!schema.served) return false;
    const actual: { name: string; timestamp: string }[] = await manager.query(
      'SELECT name, timestamp::text FROM public.migrations LIMIT $1',
      [expected.size + 1],
    );
    if (actual.length !== expected.size) return false;
    return (
      new Set(actual.map(({ name }) => name)).size === expected.size &&
      actual.every(({ name, timestamp }) => expected.get(name) === timestamp)
    );
  });
}
