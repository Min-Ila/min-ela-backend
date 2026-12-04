import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceComponentCode as Component } from '../catalog/constants/service-component-code.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { PricingAdminInputError } from './pricing-admin.dto.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { RateType } from './rate-registry.js';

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

  it.each([
    [null, 'RATE_COMPONENT_NOT_FOUND'],
    [
      { id: ids.component, code: Component.ARRANGEMENT },
      'RATE_COMPONENT_INCOMPATIBLE',
    ],
    [
      { id: ids.component, code: Component.PACKING },
      'RATE_COMPONENT_BINDING_UNRESOLVED',
    ],
  ])(
    'validates explicit packing component reference %o without approving a binding',
    async (component, code) => {
      const { validator, manager, catalog } = fixture();
      catalog.findComponentById.mockResolvedValue(component);
      await expect(
        validator.validate(
          input('COMPANY_PACKING_PER_BOX', {
            serviceId: ids.moving,
            componentId: ids.component,
          }),
          manager,
        ),
      ).rejects.toMatchObject({ code });
      expect(catalog.findComponentById).toHaveBeenCalledExactlyOnceWith(
        ids.component,
        { manager },
      );
    },
  );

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

  it('separates known global-only tariffs from missing public zone validation', async () => {
    const { validator, manager } = fixture();
    await expect(
      validator.validate(
        input('PACKAGE_BASE', { packageId: ids.pkg, deliveryZoneId: 1 }),
        manager,
      ),
    ).rejects.toMatchObject({ code: 'RATE_ZONE_PROHIBITED' });
    await expect(
      validator.validate(input('BOX_DEPOSIT', { deliveryZoneId: 1 }), manager),
    ).rejects.toMatchObject({ code: 'RATE_ZONE_LOOKUP_UNAVAILABLE' });
  });

  it.each([
    ['TRANSPORT_DISTANCE', ids.full],
    ['TRANSPORT_MINIMUM', ids.moving],
    ['BOX_DEPOSIT', ids.box],
    ['BOX_DAMAGE', ids.box],
    ['BOX_LOSS', ids.box],
    ['FURNITURE_TRIP_BASE', ids.furniture],
    ['FLOOR_NONE', ids.furniture],
    ['FLOOR_PASSENGER', ids.full],
    ['FLOOR_FREIGHT', ids.furniture],
  ] as const)(
    'fails closed until the storage scope for %s is approved',
    async (rateType, serviceId) => {
      const { validator, manager } = fixture();
      await expect(
        validator.validate(input(rateType, { serviceId }), manager),
      ).rejects.toMatchObject({ code: 'RATE_SCOPE_POLICY_UNRESOLVED' });
    },
  );
});
