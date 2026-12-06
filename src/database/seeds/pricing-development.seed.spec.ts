import { describe, expect, it } from 'vitest';

import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import { getCommercialRateRule } from '../../modules/pricing/commercial-rate-rules.js';
import { RATE_REGISTRY } from '../../modules/pricing/rate-registry.js';
import { developmentRatePlan } from './pricing-development.seed.js';

describe('development pricing fixture plan', () => {
  const services = {
    BOX_RENTAL: 21,
    BOX_RENTAL_MOVING: 35,
    FURNITURE_MOVING: 42,
    FULL_MOVING: 84,
  };
  const packages = {
    HOME_SMALL: 111,
    HOME_MEDIUM: 222,
    HOME_LARGE: 333,
    OFFICE: 444,
  };
  const rows = developmentRatePlan(services, packages);

  it('covers all tariff types with 24 unique commercial keys', () => {
    expect(rows).toHaveLength(24);
    expect(new Set(rows.map((row) => row.rateType))).toEqual(
      new Set(Object.keys(RATE_REGISTRY)),
    );
    expect(
      new Set(
        rows.map((row) =>
          JSON.stringify([row.rateType, row.serviceId, row.packageId]),
        ),
      ).size,
    ).toBe(24);
    for (const row of rows) {
      const rule = getCommercialRateRule(row.rateType);
      expect(
        row.packageId !== null
          ? 'PACKAGE'
          : row.serviceId !== null
            ? 'SERVICE'
            : 'GENERAL',
      ).toBe(rule.scope);
      if (row.serviceId !== null) {
        const key = (Object.keys(services) as (keyof typeof services)[]).find(
          (key) => services[key] === row.serviceId,
        );
        expect(key).toBeDefined();
        if (key) expect(rule.services).toContain(ServiceSlug[key]);
      }
    }
  });

  it('maps package codes to supplied IDs, and keeps floors separate per service', () => {
    expect(
      rows
        .filter((row) => row.rateType === 'PACKAGE_BASE')
        .map(({ packageId, amount }) => [packageId, amount]),
    ).toEqual([
      [111, '5000'],
      [222, '8000'],
      [333, '12000'],
      [444, '15000'],
    ]);
    expect(
      rows
        .filter((row) => row.rateType === 'FLOOR_NONE')
        .map(({ serviceId, amount }) => [serviceId, amount]),
    ).toEqual([
      [42, '500'],
      [84, '500'],
    ]);
  });
});
