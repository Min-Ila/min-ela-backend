import 'reflect-metadata';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { CatalogReader } from './catalog-reader.js';
import { Package, PackagePropertyCategory } from './entities/package.entity.js';
import { Service } from './entities/service.entity.js';

const service = {
  id: 12,
  slug: 'full-moving',
  nameAr: 'النقل الكامل',
  nameEn: 'Full Moving',
};

const pkg = {
  id: 24,
  serviceId: 99,
  code: 'HOME_SMALL',
  nameAr: 'الباقة الصغيرة',
  nameEn: 'Small',
  description: 'Small moving package',
  propertyCategory: PackagePropertyCategory.HOME,
  minAreaM2: '80.00',
  maxAreaM2: '120.00',
  minRooms: 2,
  maxRooms: 3,
  inspectionRequired: false,
  includedBoxes: 30,
  includedTrips: 1,
  includedRentalDays: 7,
  includesPacking: true,
  includesDisassembly: true,
  includesAssembly: true,
  includesArrangement: true,
};

function createManager(isTransactionActive = false) {
  const findOne = vi.fn();
  const manager = {
    findOne,
    queryRunner: { isTransactionActive },
  } as unknown as EntityManager;
  return { manager, findOne };
}

describe('CatalogReader', () => {
  it.each([true, false])(
    'reads a service with isActive=%s',
    async (isActive) => {
      const { manager, findOne } = createManager();
      findOne.mockResolvedValue(
        Object.assign(new Service(), service, { isActive }),
      );

      await expect(
        new CatalogReader(manager).findServiceById(service.id),
      ).resolves.toStrictEqual({ ...service, isActive });
      expect(findOne).toHaveBeenCalledExactlyOnceWith(Service, {
        where: { id: service.id },
      });
    },
  );

  it.each([true, false])(
    'reads a package with isActive=%s and its owning service ID',
    async (isActive) => {
      const { manager, findOne } = createManager();
      findOne.mockResolvedValue(
        Object.assign(new Package(), pkg, { isActive }),
      );

      const result = await new CatalogReader(manager).findPackageById(pkg.id);

      expect(result).toStrictEqual({ ...pkg, isActive });
      expect(result?.serviceId).not.toBe(service.id);
      expect(findOne).toHaveBeenCalledExactlyOnceWith(Package, {
        where: { id: pkg.id },
      });
    },
  );

  it('returns null for missing records', async () => {
    const { manager, findOne } = createManager();
    findOne.mockResolvedValue(null);
    const reader = new CatalogReader(manager);

    await expect(reader.findServiceById(404)).resolves.toBeNull();
    await expect(reader.findPackageById(404)).resolves.toBeNull();
  });

  it('uses the supplied manager for unlocked and locked reads without falling back', async () => {
    const fallback = createManager();
    const caller = createManager(true);
    caller.findOne.mockResolvedValue(null);
    const reader = new CatalogReader(fallback.manager);
    const locked = {
      manager: caller.manager,
      lock: 'pessimistic_write',
    } as const;

    await reader.findServiceById(service.id, { manager: caller.manager });
    await reader.findPackageById(pkg.id, { manager: caller.manager });
    await reader.findServiceById(service.id, locked);
    await reader.findPackageById(pkg.id, locked);

    expect(caller.findOne.mock.calls).toEqual([
      [Service, { where: { id: service.id } }],
      [Package, { where: { id: pkg.id } }],
      [
        Service,
        { where: { id: service.id }, lock: { mode: 'pessimistic_write' } },
      ],
      [Package, { where: { id: pkg.id }, lock: { mode: 'pessimistic_write' } }],
    ]);
    expect(fallback.findOne).not.toHaveBeenCalled();
  });

  it('requires an active caller transaction for a lock', async () => {
    const { manager, findOne } = createManager();
    const reader = new CatalogReader(manager);

    await expect(
      reader.findServiceById(service.id, {
        manager,
        lock: 'pessimistic_write',
      }),
    ).rejects.toThrow(
      'Catalog row locking requires an active transaction manager',
    );
    expect(findOne).not.toHaveBeenCalled();
  });
});
