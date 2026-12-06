import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateStaffOnboardings1796219017818 } from '../../../project/src/database/migrations/1796219017818-CreateStaffOnboardings.js';
import { CreateIdentityProviderOperations1796219017822 } from '../../../project/src/database/migrations/1796219017822-CreateIdentityProviderOperations.js';

function columns(sql: string, table: string) {
  const start =
    sql.indexOf(`CREATE TABLE ${table} (`) + `CREATE TABLE ${table} (`.length;
  const end = sql.indexOf(',\n CONSTRAINT', start);
  expect(end).toBeGreaterThan(start);
  return sql
    .slice(start, end)
    .split(',')
    .map((column) => column.trim().replace(/\s+/g, ' '));
}

describe('SCHEMA-R01 physical migration reconciliation', () => {
  it('matches the M09 named fields, types, defaults, reservations and closure controls', async () => {
    const query = vi.fn();
    await new CreateStaffOnboardings1796219017818().up({
      query,
    } as unknown as QueryRunner);
    const [[sql]]: string[][] = query.mock.calls;
    expect(columns(sql, 'staff_onboardings')).toEqual([
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'kind varchar(16) NOT NULL',
      "state varchar(16) NOT NULL DEFAULT 'OPEN'",
      'generation bigint NOT NULL DEFAULT 1',
      'target_email varchar(254)',
      'target_phone varchar(16)',
      'intended_role_id integer NOT NULL',
      'warehouse_id uuid',
      'issued_by_user_id uuid',
      'bootstrap_operator_ref varchar(200)',
      'issued_at timestamptz NOT NULL DEFAULT now()',
      'expires_at timestamptz NOT NULL',
      'verifier_digest bytea',
      'verifier_key_version smallint',
      'accepted_at timestamptz',
      'provider_subject varchar(255)',
      'provider_client_id varchar(255)',
      'provider_connection varchar(255)',
      'email_verified_at timestamptz',
      'phone_verified_at timestamptz',
      'activated_user_id uuid UNIQUE',
      'activated_at timestamptz',
      'revoked_at timestamptz',
      'created_at timestamptz NOT NULL DEFAULT now()',
      'updated_at timestamptz NOT NULL DEFAULT now()',
    ]);
    for (const [key, table] of [
      ['intended_role_id', 'roles'],
      ['warehouse_id', 'warehouses'],
      ['issued_by_user_id', 'users'],
      ['activated_user_id', 'users'],
    ])
      expect(sql).toContain(
        `FOREIGN KEY (${key}) REFERENCES ${table}(id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
      );
    expect(
      sql.match(/CONSTRAINT chk_staff_onboardings_\d+ CHECK/g),
    ).toHaveLength(12);
    expect(sql).toContain(
      "CREATE UNIQUE INDEX uq_staff_onboardings_bootstrap ON staff_onboardings(kind) WHERE kind = 'BOOTSTRAP'",
    );
    for (const column of ['target_email', 'target_phone', 'provider_subject'])
      expect(sql).toContain(
        `ON staff_onboardings(${column}) WHERE state = 'OPEN' AND ${column} IS NOT NULL`,
      );
    expect(sql).toContain(
      "ON staff_onboardings(expires_at,id) WHERE state = 'OPEN'",
    );
    expect(sql).toContain("OLD.state <> 'OPEN'");
    expect(sql).toContain('NEW.generation - OLD.generation <> 1');
    expect(sql).toContain('NEW.accepted_at IS DISTINCT FROM OLD.accepted_at');
    expect(sql).toContain('Bootstrap reservation is permanent');
  });

  it('matches the M13 named fields, types, defaults, leases and convergence controls', async () => {
    const query = vi.fn();
    await new CreateIdentityProviderOperations1796219017822().up({
      query,
    } as unknown as QueryRunner);
    const [[sql]]: string[][] = query.mock.calls;
    expect(columns(sql, 'identity_provider_operations')).toEqual([
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'onboarding_id uuid',
      'user_id uuid',
      'kind varchar(40) NOT NULL',
      'generation bigint NOT NULL',
      "status varchar(16) NOT NULL DEFAULT 'PENDING'",
      'provider_correlation varchar(200)',
      'attempt_count integer NOT NULL DEFAULT 0',
      'next_attempt_at timestamptz',
      'lease_token uuid',
      'lease_expires_at timestamptz',
      'outcome_code varchar(50)',
      'created_at timestamptz NOT NULL DEFAULT now()',
      'finished_at timestamptz',
    ]);
    for (const [key, table] of [
      ['onboarding_id', 'staff_onboardings'],
      ['user_id', 'users'],
    ]) {
      expect(sql).toContain(
        `FOREIGN KEY (${key}) REFERENCES ${table}(id) ON DELETE RESTRICT ON UPDATE RESTRICT`,
      );
      expect(sql).toContain(
        `ON identity_provider_operations(${key},kind,generation) WHERE ${key} IS NOT NULL`,
      );
      expect(sql).toContain(
        `ON identity_provider_operations(${key}) WHERE status = 'RUNNING' AND ${key} IS NOT NULL`,
      );
    }
    expect(
      sql.match(/CONSTRAINT chk_identity_provider_operations_\d+ CHECK/g),
    ).toHaveLength(4);
    expect(sql).toContain('generation > 0 AND attempt_count BETWEEN 0 AND 5');
    expect(sql).toContain(
      "(status = 'PENDING') = (next_attempt_at IS NOT NULL)",
    );
    expect(sql).toContain("(status = 'RUNNING') = (lease_token IS NOT NULL)");
    expect(sql).toContain(
      "(status = 'RUNNING') = (lease_expires_at IS NOT NULL)",
    );
    expect(sql).toContain(
      "ON identity_provider_operations(next_attempt_at,id) WHERE status = 'PENDING'",
    );
    expect(sql).toContain(
      "ON identity_provider_operations(lease_expires_at,id) WHERE status = 'RUNNING'",
    );
    expect(sql).toContain(
      "OLD.status IN ('SUCCEEDED','SUPERSEDED','REVIEW') AND NEW IS DISTINCT FROM OLD",
    );
  });
});
