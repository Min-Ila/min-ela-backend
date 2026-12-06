import { describe, expect, it } from 'vitest';

import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionRegistry } from '../../../project/src/permissions/permission-registry.js';
import { PermissionMatrix } from '../../../project/src/roles/permission-matrix.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import {
  adminMigrations,
  connectEmptyTestDatabase,
  latestDevelopMigrations,
  migrations,
} from '../../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'combined branch upgrades',
  () => {
    it.each([
      ['min_ela_latest_develop_upgrade_test', latestDevelopMigrations],
      ['min_ela_admin_merge_upgrade_test', adminMigrations],
    ] as const)(
      'applies the pending ledger for %s and matches merged schema and grants',
      async (name, baseline) => {
        const database = await connectEmptyTestDatabase(name, baseline);
        try {
          await database.runMigrations();
          await database.destroy();
          database.setOptions({ migrations });
          await database.initialize();

          const applied = await database.runMigrations();
          const previous = new Set(baseline.map(({ name }) => name));
          expect(applied.map(({ name }) => name)).toEqual(
            migrations
              .map(({ name }) => name)
              .filter((name) => !previous.has(name)),
          );
          expect(await database.showMigrations()).toBe(false);
          expect(
            (await database.driver.createSchemaBuilder().log()).upQueries,
          ).toEqual([]);
          const permissions = await database
            .getRepository(PermissionEntity)
            .find();
          expect(
            permissions.map(({ code, name }) => `${code}:${name}`).sort(),
          ).toEqual(
            Object.values(PermissionRegistry)
              .map(({ code, name }) => `${code}:${name}`)
              .sort(),
          );
          const grants = await database
            .getRepository(RolePermissionEntity)
            .find({
              relations: { role: true, permission: true },
            });
          expect(
            grants
              .map(
                ({ role, permission, scope }) =>
                  `${role.code}:${permission.code}:${scope}`,
              )
              .sort(),
          ).toEqual(
            Object.entries(PermissionMatrix)
              .flatMap(([role, grants]) =>
                grants.map(
                  ({ permissionCode, scope }) =>
                    `${role}:${permissionCode}:${scope}`,
                ),
              )
              .sort(),
          );
        } finally {
          if (database.isInitialized) await database.destroy();
        }
      },
      30_000,
    );
  },
);
