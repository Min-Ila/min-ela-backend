import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { GrantAdminCatalogComponentUpdate1796219017813 } from '../../../project/src/database/migrations/1796219017813-GrantAdminCatalogComponentUpdate.js';

const migration = new GrantAdminCatalogComponentUpdate1796219017813();
const adminId = 42;
const permissionId = 197;
const adminGrant = { role_id: adminId, scope: 'ALL' };
const otherGrant = { role_id: 81, scope: 'ALL' };
const lock =
  'LOCK TABLE "roles", "permissions", "role_permissions" IN SHARE ROW EXCLUSIVE MODE';

function createRunner(isTransactionActive = true) {
  const query = vi.fn<QueryRunner['query']>();
  return {
    query,
    runner: { isTransactionActive, query } as unknown as QueryRunner,
  };
}

function persistedState(grants: { role_id: number; scope: string }[]) {
  const fixture = createRunner();
  fixture.query
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce([{ id: adminId }])
    .mockResolvedValueOnce([{ id: permissionId }])
    .mockResolvedValueOnce(grants);
  return fixture;
}

describe('Admin component grant migration', () => {
  it.each(['up', 'down'] as const)(
    'requires a caller transaction for %s',
    async (direction) => {
      const { query, runner } = createRunner(false);
      await expect(migration[direction](runner)).rejects.toThrow(
        'requires a transaction',
      );
      expect(query).not.toHaveBeenCalled();
    },
  );

  it.each(['up', 'down'] as const)(
    'rejects a missing ADMIN role on %s',
    async (direction) => {
      const { query, runner } = createRunner();
      query.mockResolvedValueOnce(undefined).mockResolvedValueOnce([]);
      await expect(migration[direction](runner)).rejects.toThrow(
        'requires the ADMIN role',
      );
      expect(query).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['up', 'down'] as const)(
    'rejects a missing definition on %s',
    async (direction) => {
      const { query, runner } = createRunner();
      query
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ id: adminId }])
        .mockResolvedValueOnce([]);
      await expect(migration[direction](runner)).rejects.toThrow(
        'requires catalog.components.update',
      );
      expect(query).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    ['the exact grant', adminGrant],
    ['the wrong scope', { ...adminGrant, scope: 'OWN' }],
    ['another role', otherGrant],
  ] as const)(
    'rejects an existing grant for %s on up',
    async (_case, grant) => {
      const { query, runner } = persistedState([grant]);
      await expect(migration.up(runner)).rejects.toThrow(
        'Unexpected RBAC state',
      );
      expect(query).toHaveBeenCalledTimes(4);
    },
  );

  it('takes ordered locks and inserts one row using the resolved IDs', async () => {
    const { query, runner } = persistedState([]);
    query.mockResolvedValueOnce({ affected: 1 });
    await migration.up(runner);
    expect(query.mock.calls).toEqual([
      [lock],
      ['SELECT "id" FROM "roles" WHERE "code" = $1', ['ADMIN']],
      [
        'SELECT "id" FROM "permissions" WHERE "code" = $1',
        ['catalog.components.update'],
      ],
      [expect.stringContaining('WHERE "permission_id" = $1'), [permissionId]],
      [
        expect.stringMatching(
          /^INSERT INTO "role_permissions" \("role_id", "permission_id", "scope"\)\s+VALUES \(\$1, \$2, \$3\)$/,
        ),
        [adminId, permissionId, 'ALL'],
        true,
      ],
    ]);
  });

  it.each([
    { state: 'missing', grants: [] },
    { state: 'wrong scope', grants: [{ ...adminGrant, scope: 'OWN' }] },
    { state: 'wrong role', grants: [otherGrant] },
    { state: 'extra role', grants: [adminGrant, otherGrant] },
  ])('rejects a $state grant on down', async ({ grants }) => {
    const { query, runner } = persistedState(grants);
    await expect(migration.down(runner)).rejects.toThrow(
      'rollback blocked by RBAC state drift',
    );
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('rejects an incoming foreign key on down', async () => {
    const { query, runner } = persistedState([adminGrant]);
    query.mockResolvedValueOnce([{ conname: 'component_grant_dependency' }]);
    await expect(migration.down(runner)).rejects.toThrow(
      'rollback blocked by RBAC dependencies',
    );
    expect(query).toHaveBeenCalledTimes(5);
  });

  it('takes the same locks and deletes only the exact row after checking dependencies', async () => {
    const { query, runner } = persistedState([adminGrant]);
    query.mockResolvedValueOnce([]).mockResolvedValueOnce({ affected: 1 });
    await migration.down(runner);
    expect(query.mock.calls).toEqual([
      [lock],
      ['SELECT "id" FROM "roles" WHERE "code" = $1', ['ADMIN']],
      [
        'SELECT "id" FROM "permissions" WHERE "code" = $1',
        ['catalog.components.update'],
      ],
      [expect.stringContaining('WHERE "permission_id" = $1'), [permissionId]],
      [
        expect.stringContaining(
          `contype = 'f' AND confrelid = '"role_permissions"'::regclass`,
        ),
      ],
      [
        expect.stringMatching(
          /^DELETE FROM "role_permissions"\s+WHERE "role_id" = \$1 AND "permission_id" = \$2 AND "scope" = \$3$/,
        ),
        [adminId, permissionId, 'ALL'],
        true,
      ],
    ]);
  });

  it.each([0, 2])(
    'rejects an affected count of %i in both directions',
    async (affected) => {
      const up = persistedState([]);
      up.query.mockResolvedValueOnce({ affected });
      await expect(migration.up(up.runner)).rejects.toThrow(
        'insertion count mismatch',
      );

      const down = persistedState([adminGrant]);
      down.query.mockResolvedValueOnce([]).mockResolvedValueOnce({ affected });
      await expect(migration.down(down.runner)).rejects.toThrow(
        'deletion count mismatch',
      );
    },
  );
});
