import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';

import { RenameDefaultPackageDisplayNames1796342400002 } from '../../../project/src/database/migrations/1796342400002-RenameDefaultPackageDisplayNames.js';
import { seedPackages } from '../../../project/src/database/seeds/packages.seed.js';
import { seedDevelopmentPricing } from '../../../project/src/database/seeds/pricing-development.seed.js';
import { seedServiceComponents } from '../../../project/src/database/seeds/service-components.seed.js';
import { seedServices } from '../../../project/src/database/seeds/services.seed.js';
import { Package } from '../../../project/src/catalog/entities/package.entity.js';
import { PriceRate } from '../../../project/src/pricing/entities/price-rate.entity.js';
import {
  connectEmptyTestDatabase,
  migrateTestDatabase,
  migrations,
  prePackageRenameMigrations,
  removeExpirationIndexFromFixture,
} from '../../support/postgres.js';

const existingNames = [
  { code: 'HOME_LARGE', nameAr: 'الباقة الكبيرة', nameEn: 'Large' },
  { code: 'HOME_MEDIUM', nameAr: 'الباقة المتوسطة', nameEn: 'Medium' },
  { code: 'HOME_SMALL', nameAr: 'الباقة الصغيرة', nameEn: 'Small' },
  { code: 'OFFICE', nameAr: 'باقة المكاتب', nameEn: 'Office' },
];

const newNames = [
  { code: 'HOME_LARGE', nameAr: 'من إلى 80', nameEn: 'Min Ila 80' },
  { code: 'HOME_MEDIUM', nameAr: 'من إلى 50', nameEn: 'Min Ila 50' },
  { code: 'HOME_SMALL', nameAr: 'من إلى 30', nameEn: 'Min Ila 30' },
  { code: 'OFFICE', nameAr: 'من إلى Business', nameEn: 'Min Ila Business' },
];

async function seedCatalog(db: DataSource) {
  await db.transaction(async (manager) => {
    await seedServiceComponents(manager);
    await seedServices(manager);
    await seedPackages(manager);
  });
}

function packageNames(db: DataSource) {
  return db.getRepository(Package).find({
    select: { code: true, nameAr: true, nameEn: true },
    order: { code: 'ASC' },
  });
}

async function packageAttributes(db: DataSource) {
  const rows: { attributes: unknown }[] = await db.query(`
    SELECT to_jsonb(p) - ARRAY['name_ar', 'name_en', 'updated_at'] AS attributes
    FROM public.packages AS p ORDER BY p.code
  `);
  return rows.map(({ attributes }) => attributes);
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Default package display names',
  () => {
    it('renames existing packages in place and preserves later edits on rollback', async () => {
      const db = await connectEmptyTestDatabase(
        'min_ela_package_names_upgrade_test',
        prePackageRenameMigrations,
      );
      try {
        await db.runMigrations();
        await seedCatalog(db);
        const packages = db.getRepository(Package);
        for (const { code, nameAr, nameEn } of existingNames) {
          await packages.update({ code }, { nameAr, nameEn });
        }
        await db.transaction((manager) =>
          seedDevelopmentPricing(manager, true),
        );

        const attributes = await packageAttributes(db);
        const rates = () =>
          db.getRepository(PriceRate).find({ order: { id: 'ASC' } });
        const beforeRates = await rates();
        expect(
          beforeRates.filter(({ packageId }) => packageId !== null),
        ).toHaveLength(4);
        const timestamps = () =>
          packages.find({
            select: { updatedAt: true },
            order: { code: 'ASC' },
          });
        const beforeTimestamps = await timestamps();

        await db.destroy();
        db.setOptions({ migrations });
        await db.initialize();
        expect((await db.runMigrations()).map(({ name }) => name)).toEqual([
          RenameDefaultPackageDisplayNames1796342400002.name,
          'IndexIdempotencyExpiration1796342400003',
        ]);
        expect(await packageNames(db)).toEqual(newNames);
        expect(await packageAttributes(db)).toEqual(attributes);
        expect(await rates()).toEqual(beforeRates);
        for (const [index, { updatedAt }] of (await timestamps()).entries()) {
          expect(updatedAt.getTime()).toBeGreaterThan(
            beforeTimestamps[index].updatedAt.getTime(),
          );
        }

        await packages.update(
          { code: 'HOME_SMALL' },
          { nameEn: 'Edited by Admin' },
        );
        await removeExpirationIndexFromFixture(db);
        await db.undoLastMigration();
        expect(await packageNames(db)).toEqual(
          existingNames.map((names) =>
            names.code === 'HOME_SMALL'
              ? { ...names, nameAr: 'من إلى 30', nameEn: 'Edited by Admin' }
              : names,
          ),
        );
        expect(await packageAttributes(db)).toEqual(attributes);
        expect(await rates()).toEqual(beforeRates);
      } finally {
        if (db.isInitialized) await db.destroy();
      }
    });

    it('seeds the new names after a no-op migration and restores legacy names on rollback', async () => {
      const { db } = await migrateTestDatabase(
        'min_ela_package_names_fresh_test',
      );
      try {
        expect(await packageNames(db)).toEqual([]);
        await seedCatalog(db);
        expect(await packageNames(db)).toEqual(newNames);
        const attributes = await packageAttributes(db);

        await removeExpirationIndexFromFixture(db);
        await db.undoLastMigration();
        expect(await packageNames(db)).toEqual(existingNames);
        expect(await packageAttributes(db)).toEqual(attributes);

        await db.runMigrations();
        expect(await packageNames(db)).toEqual(newNames);
        expect(await packageAttributes(db)).toEqual(attributes);
      } finally {
        await db.destroy();
      }
    });
  },
);
