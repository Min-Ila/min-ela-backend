import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';

import { seedServiceComponents } from '../../../src/database/seeds/service-components.seed.js';
import { seedServices } from '../../../src/database/seeds/services.seed.js';
import { Area } from '../../../src/geography/entities/area.entity.js';
import { ServiceComponent } from '../../../src/modules/catalog/entities/service-component.entity.js';
import { Service } from '../../../src/modules/catalog/entities/service.entity.js';
import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { RoleEntity } from '../../../src/roles/role.entity.js';
import { UserEntity } from '../../../src/users/user.entity.js';
import {
  authMigrations,
  connectEmptyTestDatabase,
  developMigrations,
  migrations,
} from '../../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'PostgreSQL upgrade from each merge parent',
  () => {
    it.each([
      ['min_ela_auth_upgrade_test', authMigrations],
      ['min_ela_develop_upgrade_test', developMigrations],
    ] as const)(
      'upgrades %s and preserves existing records',
      async (name, baseline) => {
        const previous = await connectEmptyTestDatabase(name, baseline);
        const merged = new DataSource({ ...previous.options, migrations });
        const auth0Id = `auth0|${randomUUID()}`;
        let existingId: string;
        try {
          expect(
            (await previous.runMigrations()).map(({ name }) => name),
          ).toEqual(baseline.map((migration) => migration.name));
          const role = await previous
            .getRepository(RoleEntity)
            .findOneByOrFail({ code: RoleCode.CUSTOMER });
          const repo = previous.getRepository(UserEntity);
          const saved = await repo.save(
            repo.create({
              auth0Id,
              email: 'existing@example.test',
              phone: '+963900000000',
              firstName: 'Existing',
              lastName: 'Customer',
              roleId: role.id,
            }),
          );
          existingId = saved.id;
          if (baseline === developMigrations) {
            await previous.transaction(async (manager) => {
              await seedServiceComponents(manager);
              await seedServices(manager);
              await manager.update(
                Service,
                { slug: 'box-rental' },
                { nameEn: 'Existing catalog title' },
              );
            });
          }
        } finally {
          await previous.destroy();
        }

        try {
          await merged.initialize();
          const expected = migrations
            .filter((migration) => !baseline.includes(migration))
            .map((migration) => migration.name);
          expect(
            (await merged.runMigrations()).map(({ name }) => name),
          ).toEqual(expected);
          expect(await merged.showMigrations()).toBe(false);
          expect(
            (await merged.driver.createSchemaBuilder().log()).upQueries,
          ).toEqual([]);
          await expect(
            merged.getRepository(UserEntity).findOneByOrFail({ auth0Id }),
          ).resolves.toMatchObject({
            id: existingId,
            email: 'existing@example.test',
          });
          expect(await merged.getRepository(Area).count()).toBe(371);

          for (let attempt = 0; attempt < 2; attempt++) {
            await merged.transaction(async (manager) => {
              await seedServiceComponents(manager);
              await seedServices(manager);
            });
          }
          expect(await merged.getRepository(ServiceComponent).count()).toBe(7);
          const catalog = merged.getRepository(Service);
          expect(await catalog.count()).toBe(4);
          expect(
            (await catalog.findOneByOrFail({ slug: 'box-rental' })).nameEn,
          ).toBe(
            baseline === developMigrations
              ? 'Existing catalog title'
              : 'Box Rental',
          );
        } finally {
          if (merged.isInitialized) await merged.destroy();
        }
      },
    );
  },
);
