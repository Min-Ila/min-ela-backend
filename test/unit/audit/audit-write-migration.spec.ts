import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { EnforceAuditWrites1796219017812 } from '../../../project/src/database/migrations/1796219017812-EnforceAuditWrites.js';

const migration = new EnforceAuditWrites1796219017812();

function runner(isTransactionActive: boolean) {
  const query = vi.fn<(sql: string) => Promise<void>>();
  return {
    query,
    queryRunner: { isTransactionActive, query } as unknown as QueryRunner,
  };
}

describe('Audit write enforcement migration SQL generation', () => {
  it('emits the invoker insert trigger and descending index in one transaction', async () => {
    const { query, queryRunner } = runner(true);
    await migration.up(queryRunner);
    expect(query).toHaveBeenCalledTimes(1);
    const [[sql]] = query.mock.calls;
    expect(sql).toContain('SECURITY INVOKER');
    expect(sql).toContain('CASE NEW.actor_type::text');
    expect(sql).toContain('BEFORE INSERT ON "public"."audit_logs"');
    expect(sql).toContain(
      'FOR EACH ROW EXECUTE FUNCTION "public"."validate_audit_insert"()',
    );
    expect(sql).toContain(
      'ON "public"."audit_logs" USING btree ("created_at" DESC, "id" DESC)',
    );
    expect(sql).not.toMatch(
      /\b(?:ALTER TABLE|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/i,
    );
  });

  it('refuses execution without an active transaction', async () => {
    const { query, queryRunner } = runner(false);
    await expect(migration.up(queryRunner)).rejects.toThrow(
      'requires a transaction',
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses an automatic rollback without emitting SQL', async () => {
    const { query, queryRunner } = runner(true);
    await expect(migration.down(queryRunner)).rejects.toThrow(
      'requires operational approval',
    );
    expect(query).not.toHaveBeenCalled();
  });
});
