import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { PriceRate } from './entities/price-rate.entity.js';
import { TaxRate } from './entities/tax-rate.entity.js';
import { PricingAdminQueries } from './pricing-admin-queries.js';
import {
  PricingAdminInputError,
  validateRateInputStructure,
} from './pricing-admin.dto.js';

const base = {
  rateType: 'PACKAGE_BASE',
  pricingUnit: 'FIXED',
  currencyCode: 'SYP',
  amount: '0',
  packageId: 1,
  reason: ' initial tariff ',
};

describe('rate administration structural validation', () => {
  it('preserves zero and the maximum exact decimal, and normalizes omitted IDs', () => {
    expect(validateRateInputStructure(base)).toEqual({
      ...base,
      reason: 'initial tariff',
      componentId: null,
      deliveryZoneId: null,
      serviceId: null,
    });
    const amount = '999999999999999.9999';
    expect(validateRateInputStructure({ ...base, amount }).amount).toBe(amount);
  });

  it.each([
    undefined,
    null,
    0,
    '-0.01',
    'NaN',
    'Infinity',
    '1e2',
    '1.00001',
    '1000000000000000',
  ])('rejects invalid amount %o', (amount) =>
    expect(() => validateRateInputStructure({ ...base, amount })).toThrow(
      PricingAdminInputError,
    ),
  );

  it.each([
    { currencyCode: 'USD' },
    { rateType: 'UNREGISTERED' },
    { pricingUnit: 'PER_HOUR' },
    { pricingUnit: 'INVALID' },
    { packageId: null },
    { packageId: 2147483648 },
    { packageId: 1.5 },
    { deliveryZoneId: 0 },
    { deliveryZoneId: -1 },
    { serviceId: 1 },
    { componentId: 1 },
    { reason: '   ' },
    { reason: undefined },
    { effectiveFrom: '2026-01-01T00:00:00Z' },
    { effectiveTo: null },
  ])('rejects invalid or server-owned fields %o', (patch) => {
    expect(() => validateRateInputStructure({ ...base, ...patch })).toThrow(
      PricingAdminInputError,
    );
  });
});

function queryFixture(rows: object[], total: number) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    take: vi.fn().mockReturnThis(),
    getManyAndCount: vi.fn().mockResolvedValue([rows, total]),
  };
  const createQueryBuilder = vi.fn().mockReturnValue(builder);
  const getRepository = vi.fn().mockReturnValue({ createQueryBuilder });
  const manager = { getRepository } as unknown as EntityManager;
  return { builder, manager, getRepository };
}

describe('PricingAdminQueries', () => {
  it('lists historical rows by default and preserves exact monetary strings', async () => {
    const rows = [
      {
        id: 'expired',
        amount: '999999999999999.9999',
        effectiveTo: new Date(),
      },
    ];
    const { builder, manager, getRepository } = queryFixture(rows, 1);
    expect(
      await new PricingAdminQueries(manager).listPriceRates({
        page: 1,
        limit: 20,
      }),
    ).toEqual({
      items: rows,
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });
    expect(getRepository).toHaveBeenCalledWith(PriceRate);
    expect(builder.andWhere).not.toHaveBeenCalled();
    expect(builder.orderBy).toHaveBeenCalledWith('rate.effectiveFrom', 'DESC');
    expect(builder.addOrderBy).toHaveBeenCalledWith('rate.id', 'ASC');
  });

  it('binds price filters, uses half-open bounds with null ends, and uses the caller manager', async () => {
    const fallback = queryFixture([], 0);
    const tx = queryFixture([], 44);
    const activeAt = '2026-12-04T12:00:00.123456+03:00';
    const result = await new PricingAdminQueries(
      fallback.manager,
    ).listPriceRates(
      {
        rateType: 'PACKAGE_BASE',
        packageId: 10,
        zoneId: 3,
        currencyCode: 'SYP',
        activeAt,
        page: 2,
        limit: 10,
      },
      tx.manager,
    );
    expect(fallback.getRepository).not.toHaveBeenCalled();
    expect(tx.builder.andWhere.mock.calls).toEqual([
      ['rate.rateType = :rateType', { rateType: 'PACKAGE_BASE' }],
      ['rate.packageId = :packageId', { packageId: 10 }],
      ['rate.currencyCode = :currencyCode', { currencyCode: 'SYP' }],
      ['rate.deliveryZoneId = :deliveryZoneId', { deliveryZoneId: 3 }],
      [
        'rate.effectiveFrom <= :activeAt AND (rate.effectiveTo IS NULL OR rate.effectiveTo > :activeAt)',
        { activeAt },
      ],
    ]);
    expect(tx.builder.skip).toHaveBeenCalledWith(10);
    expect(tx.builder.take).toHaveBeenCalledWith(10);
    expect(result.totalPages).toBe(5);
  });

  it('lists tax history and preserves percentages as strings', async () => {
    const rows = [{ id: 'historic', ratePercent: '7.1250' }];
    const { builder, manager, getRepository } = queryFixture(rows, 1);
    const queries = new PricingAdminQueries(manager);
    expect(
      (await queries.listTaxRates({ code: 'TEST', page: 1, limit: 20 })).items,
    ).toEqual(rows);
    expect(getRepository).toHaveBeenCalledWith(TaxRate);
    expect(builder.andWhere.mock.calls).toEqual([
      ['tax.code = :code', { code: 'TEST' }],
    ]);
    const activeAt = '2026-12-04T09:00:00Z';
    await queries.listTaxRates({ activeAt, page: 1, limit: 20 });
    expect(builder.andWhere).toHaveBeenLastCalledWith(
      'tax.effectiveFrom <= :activeAt AND (tax.effectiveTo IS NULL OR tax.effectiveTo > :activeAt)',
      { activeAt },
    );
  });

  it.each([
    { activeAt: '2026-12-04' },
    { activeAt: '2026-02-30T12:00:00Z' },
    { serviceId: null },
    { serviceId: 0 },
    { limit: 101 },
    { page: Number.MAX_SAFE_INTEGER },
  ])('fails before querying for invalid query %o', async (patch) => {
    const { manager, getRepository } = queryFixture([], 0);
    await expect(
      new PricingAdminQueries(manager).listPriceRates({
        page: 1,
        limit: 20,
        ...patch,
      } as Parameters<PricingAdminQueries['listPriceRates']>[0]),
    ).rejects.toBeInstanceOf(PricingAdminInputError);
    expect(getRepository).not.toHaveBeenCalled();
  });
});
