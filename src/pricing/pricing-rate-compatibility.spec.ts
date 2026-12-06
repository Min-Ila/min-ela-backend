import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { PricingAdminInputError } from './pricing-admin.dto.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { PRICING_UNITS, RATE_REGISTRY } from './rate-registry.js';
import type { RateType } from './rate-registry.js';
import { resolveRate } from './rate-resolver.js';

const ids = {
  box: 11,
  moving: 22,
  furniture: 33,
  full: 44,
  pkg: 55,
  component: 66,
};
const services = new Map([
  [ids.box, ServiceSlug.BOX_RENTAL],
  [ids.moving, ServiceSlug.BOX_RENTAL_MOVING],
  [ids.furniture, ServiceSlug.FURNITURE_MOVING],
  [ids.full, ServiceSlug.FULL_MOVING],
]);

function fixture() {
  const catalog = {
    findServiceById: vi
      .fn<CatalogReader['findServiceById']>()
      .mockImplementation(async (id) => {
        const slug = services.get(id);
        return slug
          ? { id, slug, nameAr: '', nameEn: '', isActive: false }
          : null;
      }),
    findPackageById: vi.fn<CatalogReader['findPackageById']>(),
    findComponentById: vi.fn<CatalogReader['findComponentById']>(),
  };
  const manager = {} as EntityManager;
  const validator = new PricingRateCompatibility(
    catalog as unknown as CatalogReader,
  );
  return { catalog, manager, validator };
}

function input(rateType: RateType, patch: object = {}) {
  return {
    rateType,
    pricingUnit: RATE_REGISTRY[rateType].units[0],
    currencyCode: 'SYP',
    amount: '0',
    reason: 'test',
    ...patch,
  };
}

describe('PricingRateCompatibility', () => {
  it.each([undefined, ids.box, ids.moving])(
    'accepts shared global rental (%s)',
    async (serviceId) => {
      const { validator, manager, catalog } = fixture();
      await expect(
        validator.validate(input('BOX_RENTAL_DAILY'), manager, serviceId),
      ).resolves.toMatchObject({
        amount: '0',
        serviceId: null,
        deliveryZoneId: null,
      });
      if (serviceId)
        expect(catalog.findServiceById).toHaveBeenCalledWith(serviceId, {
          manager,
        });
      else expect(catalog.findServiceById).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ serviceId: ids.box }, 'RATE_SCOPE_INCOMPATIBLE'],
    [{ packageId: ids.pkg }, 'RATE_SCOPE_INCOMPATIBLE'],
    [{ deliveryZoneId: 1 }, 'RATE_ZONE_PROHIBITED'],
  ])('rejects shared rental overrides %o', async (patch, code) => {
    const { validator, manager } = fixture();
    await expect(
      validator.validate(input('BOX_RENTAL_DAILY', patch), manager),
    ).rejects.toMatchObject({ code });
  });

  it('rejects an unrelated consuming service for a GENERAL tariff', async () => {
    const { validator, manager } = fixture();
    await expect(
      validator.validate(input('BOX_RENTAL_DAILY'), manager, ids.furniture),
    ).rejects.toMatchObject({ code: 'RATE_SERVICE_INCOMPATIBLE' });
  });

  it.each([
    [{}, 'RATE_SCOPE_INCOMPATIBLE'],
    [{ serviceId: ids.box }, 'RATE_SERVICE_INCOMPATIBLE'],
    [{ serviceId: 123 }, 'RATE_SERVICE_NOT_FOUND'],
    [{ serviceId: ids.moving, deliveryZoneId: 1 }, 'RATE_ZONE_PROHIBITED'],
  ])('rejects unsupported packing context %o', async (patch, code) => {
    const { validator, manager } = fixture();
    await expect(
      validator.validate(input('COMPANY_PACKING_PER_BOX', patch), manager),
    ).rejects.toMatchObject({ code });
  });

  it('accepts unbound global company packing only for Box Rental + Moving', async () => {
    const { validator, manager, catalog } = fixture();
    await expect(
      validator.validate(
        input('COMPANY_PACKING_PER_BOX', { serviceId: ids.moving }),
        manager,
      ),
    ).resolves.toMatchObject({
      serviceId: ids.moving,
      componentId: null,
      pricingUnit: 'PER_UNIT',
    });
    expect(catalog.findServiceById).toHaveBeenCalledExactlyOnceWith(
      ids.moving,
      { manager },
    );
  });

  it('validates a Full Moving package and its owning service with the caller manager', async () => {
    const { validator, manager, catalog } = fixture();
    catalog.findPackageById.mockResolvedValue({
      id: ids.pkg,
      serviceId: ids.full,
    } as Awaited<ReturnType<CatalogReader['findPackageById']>>);
    await expect(
      validator.validate(
        input('PACKAGE_BASE', { packageId: ids.pkg }),
        manager,
        ids.full,
      ),
    ).resolves.toMatchObject({
      packageId: ids.pkg,
      pricingUnit: 'FIXED',
      componentId: null,
      serviceId: null,
    });
    expect(catalog.findPackageById).toHaveBeenCalledExactlyOnceWith(ids.pkg, {
      manager,
    });
    expect(catalog.findServiceById).toHaveBeenCalledExactlyOnceWith(ids.full, {
      manager,
    });
    await expect(
      validator.validate(
        input('PACKAGE_BASE', { packageId: ids.pkg }),
        manager,
        ids.box,
      ),
    ).rejects.toMatchObject({
      code: 'RATE_PACKAGE_SERVICE_MISMATCH',
    });
  });

  it('rejects a missing package and a package owned by the wrong service', async () => {
    const { validator, manager, catalog } = fixture();
    const rate = input('PACKAGE_BASE', { packageId: ids.pkg });
    catalog.findPackageById.mockResolvedValueOnce(null);
    await expect(validator.validate(rate, manager)).rejects.toMatchObject({
      code: 'RATE_PACKAGE_NOT_FOUND',
    });
    catalog.findPackageById.mockResolvedValueOnce({
      id: ids.pkg,
      serviceId: ids.box,
    } as Awaited<ReturnType<CatalogReader['findPackageById']>>);
    await expect(validator.validate(rate, manager)).rejects.toMatchObject({
      code: 'RATE_SERVICE_INCOMPATIBLE',
    });
  });

  it.each([
    { packageId: null },
    { componentId: 3 },
    { pricingUnit: 'PER_UNIT' },
    { currencyCode: 'USD' },
    { serviceId: ids.full },
  ])(
    'rejects invalid PACKAGE_BASE structure before Catalog access %o',
    async (patch) => {
      const { validator, manager, catalog } = fixture();
      await expect(
        validator.validate(
          input('PACKAGE_BASE', { packageId: ids.pkg, ...patch }),
          manager,
        ),
      ).rejects.toBeInstanceOf(PricingAdminInputError);
      expect(catalog.findPackageById).not.toHaveBeenCalled();
    },
  );

  const matrix = [
    ['BOX_RENTAL_DAILY', 'PER_UNIT_DAY', 'GENERAL', [ids.box, ids.moving]],
    ['BOX_DEPOSIT', 'PER_UNIT', 'GENERAL', [ids.box, ids.moving, ids.full]],
    ['BOX_DAMAGE', 'PER_UNIT', 'GENERAL', [ids.box, ids.moving, ids.full]],
    ['BOX_LOSS', 'PER_UNIT', 'GENERAL', [ids.box, ids.moving, ids.full]],
    [
      'TRANSPORT_DISTANCE',
      'PER_KM',
      'GENERAL',
      [ids.box, ids.moving, ids.furniture, ids.full],
    ],
    ['TRANSPORT_MINIMUM', 'PER_TRIP', 'GENERAL', [ids.box, ids.moving]],
    ['COMPANY_PACKING_PER_BOX', 'PER_UNIT', 'SERVICE', [ids.moving]],
    ['FURNITURE_TRIP_BASE', 'PER_TRIP', 'SERVICE', [ids.furniture]],
    ['FLOOR_NONE', 'PER_UNIT', 'SERVICE', [ids.furniture, ids.full]],
    ['FLOOR_PASSENGER', 'PER_UNIT', 'SERVICE', [ids.furniture, ids.full]],
    ['FLOOR_FREIGHT', 'PER_UNIT', 'SERVICE', [ids.furniture, ids.full]],
    ['FULL_MOVING_EXTRA_BOX_DAY', 'PER_UNIT_DAY', 'SERVICE', [ids.full]],
    ['FULL_MOVING_EXTRA_TRIP', 'PER_TRIP', 'SERVICE', [ids.full]],
    ['FULL_MOVING_PACKING', 'PER_UNIT', 'SERVICE', [ids.full]],
    ['FULL_MOVING_DISASSEMBLY', 'FIXED', 'SERVICE', [ids.full]],
    ['FULL_MOVING_ASSEMBLY', 'FIXED', 'SERVICE', [ids.full]],
    ['FULL_MOVING_ARRANGEMENT', 'FIXED', 'SERVICE', [ids.full]],
    ['PACKAGE_BASE', 'FIXED', 'PACKAGE', [ids.full]],
  ] as const;

  it.each(matrix)(
    'enforces the complete approved rule for %s',
    async (rateType, pricingUnit, scope, permittedIds) => {
      const { validator, manager, catalog } = fixture();
      const scopeFields =
        scope === 'PACKAGE'
          ? { packageId: ids.pkg }
          : scope === 'SERVICE'
            ? { serviceId: permittedIds[0] }
            : {};
      catalog.findPackageById.mockResolvedValue({
        id: ids.pkg,
        serviceId: ids.full,
      } as Awaited<ReturnType<CatalogReader['findPackageById']>>);
      const rate = input(rateType, { ...scopeFields, pricingUnit });
      if (scope === 'GENERAL') {
        await expect(validator.validate(rate, manager)).resolves.toMatchObject({
          serviceId: null,
          packageId: null,
        });
        expect(catalog.findServiceById).not.toHaveBeenCalled();
      }
      const consumers: readonly number[] = permittedIds;
      for (const serviceId of services.keys()) {
        if (consumers.includes(serviceId)) {
          await expect(
            validator.validate(
              scope === 'SERVICE' ? { ...rate, serviceId } : rate,
              manager,
              serviceId,
            ),
          ).resolves.toMatchObject({
            pricingUnit,
            componentId: null,
            deliveryZoneId: null,
          });
          expect(catalog.findServiceById).toHaveBeenLastCalledWith(serviceId, {
            manager,
          });
        } else {
          await expect(
            validator.validate(rate, manager, serviceId),
          ).rejects.toMatchObject({
            code:
              scope === 'PACKAGE'
                ? 'RATE_PACKAGE_SERVICE_MISMATCH'
                : 'RATE_SERVICE_INCOMPATIBLE',
          });
        }
      }

      const scopeInputs = {
        GENERAL: {},
        SERVICE: { serviceId: ids.moving },
        PACKAGE: { packageId: ids.pkg },
      };
      for (const [otherScope, fields] of Object.entries(scopeInputs)) {
        if (otherScope === scope) continue;
        const invalid = validator.validate(
          input(rateType, { ...fields, pricingUnit }),
          manager,
        );
        if (RATE_REGISTRY[rateType].component === 'forbidden')
          await expect(invalid).rejects.toBeInstanceOf(PricingAdminInputError);
        else
          await expect(invalid).rejects.toMatchObject({
            code: 'RATE_SCOPE_INCOMPATIBLE',
          });
      }
      await expect(
        validator.validate({ ...rate, deliveryZoneId: 1 }, manager),
      ).rejects.toMatchObject({ code: 'RATE_ZONE_PROHIBITED' });

      const componentBound = validator.validate(
        { ...rate, componentId: ids.component },
        manager,
      );
      if (RATE_REGISTRY[rateType].component === 'forbidden')
        await expect(componentBound).rejects.toBeInstanceOf(
          PricingAdminInputError,
        );
      else
        await expect(componentBound).rejects.toMatchObject({
          code: 'RATE_COMPONENT_INCOMPATIBLE',
        });
      expect(catalog.findComponentById).not.toHaveBeenCalled();

      for (const patch of [
        { currencyCode: 'USD' },
        { pricingUnit: 'PER_HOUR' },
      ]) {
        await expect(
          validator.validate({ ...rate, ...patch }, manager),
        ).rejects.toBeInstanceOf(PricingAdminInputError);
      }
    },
  );

  it('keeps exactly the approved tariff keys and nine pricing units', () => {
    expect(Object.keys(RATE_REGISTRY).sort()).toEqual(
      matrix.map(([type]) => type).sort(),
    );
    expect(matrix).toHaveLength(18);
    expect(PRICING_UNITS).toEqual([
      'FIXED',
      'PER_UNIT',
      'PER_DAY',
      'PER_PERIOD',
      'PER_UNIT_DAY',
      'PER_KM',
      'PER_TRIP',
      'PER_HOUR',
      'PER_SQUARE_METER',
    ]);
  });

  it.each(['FLOOR_NONE', 'FLOOR_PASSENGER', 'FLOOR_FREIGHT'] as const)(
    'rejects a Furniture Moving %s tariff for a Full Moving consumer',
    async (type) => {
      const { validator, manager } = fixture();
      await expect(
        validator.validate(
          input(type, { serviceId: ids.furniture }),
          manager,
          ids.full,
        ),
      ).rejects.toMatchObject({ code: 'RATE_SERVICE_INCOMPATIBLE' });
    },
  );

  it('resolves a new tariff from the service scope through the existing resolver', () => {
    const rateType = 'FULL_MOVING_EXTRA_TRIP';
    const candidate = {
      id: 'rate',
      rateType,
      currencyCode: 'SYP',
      amount: '1000',
      pricingUnit: 'PER_TRIP',
      componentId: null,
      deliveryZoneId: null,
      packageId: null,
      serviceId: ids.full,
      effectiveFrom: new Date(0),
      effectiveTo: null,
    };
    expect(
      resolveRate(
        {
          rateType,
          currencyCode: 'SYP',
          serviceId: ids.full,
          asOf: new Date(1),
        },
        [candidate],
      ),
    ).toEqual({ rate: candidate, priority: 4, scope: 'SERVICE' });
  });
});
