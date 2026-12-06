import { describe, expect, it } from 'vitest';

import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { calculateBoxRental } from './box-rental-calculator.js';
import type { BoxRentalInput } from './box-rental-calculator.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

type Tariff = keyof BoxRentalInput['rates'];

function tariff(type: Tariff, amount: string): ResolvedRate {
  return {
    priority: 6,
    scope: 'GENERAL',
    rate: {
      id: type + '-id',
      rateType: type,
      pricingUnit: RATE_REGISTRY[type].units[0],
      currencyCode: 'SYP',
      serviceId: null,
      packageId: null,
      componentId: null,
      deliveryZoneId: null,
      amount,
      effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      effectiveTo: null,
    },
  };
}

const start = new Date('2026-12-01T09:00:00Z');
const end = new Date('2026-12-06T09:00:00Z');
const standardRates = {
  BOX_RENTAL_DAILY: tariff('BOX_RENTAL_DAILY', '20'),
  TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '50'),
  TRANSPORT_MINIMUM: tariff('TRANSPORT_MINIMUM', '500'),
  BOX_DEPOSIT: tariff('BOX_DEPOSIT', '1500'),
  BOX_DAMAGE: tariff('BOX_DAMAGE', '1000'),
  BOX_LOSS: tariff('BOX_LOSS', '1500'),
};

function request(overrides: Partial<BoxRentalInput> = {}): BoxRentalInput {
  return {
    service: { id: 21, slug: ServiceSlug.BOX_RENTAL },
    boxQuantity: 20,
    timing: {
      mode: 'ESTIMATE',
      plannedDeliveryStart: start,
      agreedReturnWindowEnd: end,
    },
    routes: {
      delivery: { distanceMeters: 4000 },
      return: { distanceMeters: 15000 },
    },
    rates: standardRates,
    ...overrides,
  };
}

function expectError(input: BoxRentalInput, code: string, message?: RegExp) {
  expect(() => calculateBoxRental(input)).toThrow(
    expect.objectContaining(
      message ? { code, message: expect.stringMatching(message) } : { code },
    ),
  );
}

describe('calculateBoxRental', () => {
  it('calculates the documented example with distinct delivery and collection routes, a separate deposit and frozen-rate facts', () => {
    const input = request();
    expect(calculateBoxRental(input)).toEqual({
      currencyCode: 'SYP',
      service: input.service,
      boxQuantity: 20,
      timing: {
        mode: 'ESTIMATE',
        deliveryStart: start.toISOString(),
        agreedReturnWindowEnd: end.toISOString(),
        elapsedMilliseconds: '432000000',
        billableDays: 5,
      },
      rental: {
        tariff: {
          rateType: 'BOX_RENTAL_DAILY',
          rateId: 'BOX_RENTAL_DAILY-id',
          pricingUnit: 'PER_UNIT_DAY',
          appliedRate: '20',
          scope: 'GENERAL',
          priority: 6,
        },
        quantity: '100',
        exactAmount: '2000',
      },
      delivery: {
        distance: { meters: '4000', kilometers: '4' },
        ...transportFixture('TRANSPORT_MINIMUM', '1', '500'),
        distanceCharge: transportFixture('TRANSPORT_DISTANCE', '4', '200'),
        minimumCharge: transportFixture('TRANSPORT_MINIMUM', '1', '500'),
      },
      return: {
        distance: { meters: '15000', kilometers: '15' },
        ...transportFixture('TRANSPORT_DISTANCE', '15', '750'),
        distanceCharge: transportFixture('TRANSPORT_DISTANCE', '15', '750'),
        minimumCharge: transportFixture('TRANSPORT_MINIMUM', '1', '500'),
      },
      exactTransportationFee: '1250',
      exactSubtotal: '3250',
      subtotal: '3250.00',
      requiredRefundableDeposit: {
        tariff: {
          rateType: 'BOX_DEPOSIT',
          rateId: 'BOX_DEPOSIT-id',
          pricingUnit: 'PER_UNIT',
          appliedRate: '1500',
          scope: 'GENERAL',
          priority: 6,
        },
        quantity: '20',
        exactAmount: '30000',
        amount: '30000.00',
      },
      settlementTariffs: {
        damage: {
          rateType: 'BOX_DAMAGE',
          rateId: 'BOX_DAMAGE-id',
          pricingUnit: 'PER_UNIT',
          appliedRate: '1000',
          scope: 'GENERAL',
          priority: 6,
        },
        loss: {
          rateType: 'BOX_LOSS',
          rateId: 'BOX_LOSS-id',
          pricingUnit: 'PER_UNIT',
          appliedRate: '1500',
          scope: 'GENERAL',
          priority: 6,
        },
      },
    });
  });

  it.each([
    [3_600_000, 1],
    [86_400_000, 1],
    [86_400_001, 2],
    [3 * 86_400_000, 3],
  ])('bills %i elapsed milliseconds as %i days', (elapsed, expectedDays) => {
    const result = calculateBoxRental(
      request({
        timing: {
          mode: 'ESTIMATE',
          plannedDeliveryStart: start,
          agreedReturnWindowEnd: new Date(start.getTime() + elapsed),
        },
      }),
    );
    expect(result.timing.billableDays).toBe(expectedDays);
    expect(result.timing.elapsedMilliseconds).toBe(String(elapsed));
  });

  it('uses the trusted actual start and agreed end, independent of collection delay', () => {
    const actualDeliveryStart = new Date('2026-12-01T12:00:00Z');
    const agreedReturnWindowEnd = new Date('2026-12-02T12:00:00Z');
    const timing = {
      mode: 'FINAL',
      actualDeliveryStart,
      agreedReturnWindowEnd,
    } as const;
    const delayed = {
      ...timing,
      actualReturnAt: new Date('2026-12-02T15:00:00Z'),
    };
    expect(calculateBoxRental(request({ timing: delayed }))).toEqual(
      calculateBoxRental(request({ timing })),
    );
    expect(calculateBoxRental(request({ timing })).timing).toMatchObject({
      mode: 'FINAL',
      deliveryStart: actualDeliveryStart.toISOString(),
      agreedReturnWindowEnd: agreedReturnWindowEnd.toISOString(),
      billableDays: 1,
    });
    expect(
      calculateBoxRental(
        request({
          timing: {
            mode: 'ESTIMATE',
            plannedDeliveryStart: start,
            agreedReturnWindowEnd,
          },
        }),
      ).timing.billableDays,
    ).toBe(2);
  });

  it.each([start, new Date(start.getTime() - 1)])(
    'rejects a return end at or before delivery start',
    (agreedReturnWindowEnd) => {
      expectError(
        request({
          timing: {
            mode: 'ESTIMATE',
            plannedDeliveryStart: start,
            agreedReturnWindowEnd,
          },
        }),
        'DURATION_INVALID',
      );
    },
  );

  it.each([new Date(NaN), '2026-12-01T09:00:00Z', undefined])(
    'rejects invalid runtime dates %s on either boundary',
    (invalid) => {
      expectError(
        request({
          timing: {
            mode: 'ESTIMATE',
            plannedDeliveryStart: invalid as Date,
            agreedReturnWindowEnd: end,
          },
        }),
        'TIMING_INVALID',
      );
      expectError(
        request({
          timing: {
            mode: 'FINAL',
            actualDeliveryStart: start,
            agreedReturnWindowEnd: invalid as Date,
          },
        }),
        'TIMING_INVALID',
      );
    },
  );

  it('does not use planned time when the final calculation lacks the actual delivery start', () => {
    const timing = {
      mode: 'FINAL',
      actualDeliveryStart: undefined as unknown as Date,
      plannedDeliveryStart: start,
      agreedReturnWindowEnd: end,
    } as const;
    expectError(request({ timing }), 'TIMING_INVALID');
  });

  it('applies the minimum independently to both confirmed zero-distance stages', () => {
    const routes = {
      delivery: { distanceMeters: 0 },
      return: { distanceMeters: 0 },
    };
    const result = calculateBoxRental(request({ routes }));
    for (const stage of [result.delivery, result.return]) {
      expect(stage.distance.kilometers).toBe('0');
      expect(stage.exactAmount).toBe('500');
      expect(stage.tariff.rateType).toBe('TRANSPORT_MINIMUM');
    }
    expect(result.exactTransportationFee).toBe('1000');
  });

  it('uses the distance rate for an exact tie and the minimum on the other stage', () => {
    const routes = {
      delivery: { distanceMeters: 10000 },
      return: { distanceMeters: 9999 },
    };
    const result = calculateBoxRental(request({ routes }));
    expect(result.delivery.exactAmount).toBe('500');
    expect(result.delivery.tariff.rateType).toBe('TRANSPORT_DISTANCE');
    expect(result.delivery.minimumCharge.exactAmount).toBe('500');
    expect(result.return.tariff.rateType).toBe('TRANSPORT_MINIMUM');
  });

  it.each(['delivery', 'return'] as const)(
    'rejects a missing or invalid %s route explicitly',
    (stage) => {
      for (const route of [
        undefined,
        { distanceMeters: -1 },
        { distanceMeters: NaN },
        { distanceMeters: Infinity },
      ]) {
        expectError(
          request({ routes: { ...request().routes, [stage]: route } }),
          'DISTANCE_INVALID',
          new RegExp(stage, 'i'),
        );
      }
    },
  );

  it('uses different exact fractional kilometer scales across stages', () => {
    const result = calculateBoxRental(
      request({
        routes: {
          delivery: { distanceMeters: 1234.56789 },
          return: { distanceMeters: 17 },
        },
        rates: {
          ...standardRates,
          TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0.1234'),
          TRANSPORT_MINIMUM: tariff('TRANSPORT_MINIMUM', '0'),
        },
      }),
    );
    expect(result.delivery.distance.kilometers).toBe('1.23456789');
    expect(result.delivery.exactAmount).toBe('0.152345677626');
    expect(result.return.exactAmount).toBe('0.0020978');
    expect(result.exactTransportationFee).toBe('0.154443477626');
    expect(result.subtotal).toBe('2000.15');
  });

  it.each(Object.keys(standardRates) as Tariff[])(
    'requires %s even with zero-distance routes',
    (type) => {
      const rates = { ...standardRates, [type]: undefined };
      expectError(
        request({
          rates,
          routes: {
            delivery: { distanceMeters: 0 },
            return: { distanceMeters: 0 },
          },
        }),
        'RATE_MISSING',
        new RegExp(type),
      );
    },
  );

  it('preserves explicit zero in all six tariffs', () => {
    const rates = Object.fromEntries(
      (Object.keys(standardRates) as Tariff[]).map((type) => [
        type,
        tariff(type, '0.0000'),
      ]),
    );
    const result = calculateBoxRental(request({ rates }));
    expect(result.subtotal).toBe('0.00');
    expect(result.requiredRefundableDeposit.amount).toBe('0.00');
    expect(result.settlementTariffs.damage.appliedRate).toBe('0.0000');
    expect(result.settlementTariffs.loss.appliedRate).toBe('0.0000');
  });

  it.each([
    { rateType: 'COMPANY_PACKING_PER_BOX' },
    { pricingUnit: 'PER_UNIT' },
    { currencyCode: 'USD' },
    { serviceId: 21 },
    { componentId: 1 },
    { deliveryZoneId: 1 },
    { packageId: 1 },
    { id: '' },
  ])('rejects incompatible resolved tariff %j', (overrides) => {
    const daily = standardRates.BOX_RENTAL_DAILY;
    expectError(
      request({
        rates: {
          ...standardRates,
          BOX_RENTAL_DAILY: { ...daily, rate: { ...daily.rate, ...overrides } },
        },
      }),
      'RATE_INCOMPATIBLE',
    );
  });

  it('rejects the wrong claimed scope and malformed monetary amounts', () => {
    expectError(
      request({
        rates: {
          ...standardRates,
          BOX_LOSS: { ...standardRates.BOX_LOSS, scope: 'SERVICE' },
        },
      }),
      'RATE_INCOMPATIBLE',
    );
    expectError(
      request({
        rates: { ...standardRates, BOX_LOSS: tariff('BOX_LOSS', '1.00001') },
      }),
      'RATE_AMOUNT_INVALID',
    );
  });

  it('rejects the consumption of general rates by an unrelated service', () => {
    const service = {
      id: 21,
      slug: ServiceSlug.FURNITURE_MOVING as unknown as typeof ServiceSlug.BOX_RENTAL,
    };
    expectError(request({ service }), 'SERVICE_INVALID');
  });

  it.each([-1, 0, 0.1, NaN, Infinity, 2_147_483_648])(
    'rejects invalid box quantity %s',
    (boxQuantity) => {
      expectError(request({ boxQuantity }), 'BOX_QUANTITY_INVALID');
    },
  );

  it('accepts the positive PostgreSQL integer quantity boundary', () => {
    expect(
      calculateBoxRental(request({ boxQuantity: 2_147_483_647 })).rental
        .quantity,
    ).toBe('10737418235');
  });

  it.each([
    ['0.0024', '0.0048', '0.00'],
    ['0.0025', '0.005', '0.01'],
    ['0.0026', '0.0052', '0.01'],
  ])(
    'rounds the sum of exact stage amounts and rounds deposit separately at %s',
    (amount, exactSubtotal, subtotal) => {
      const result = calculateBoxRental(
        request({
          boxQuantity: 2,
          routes: {
            delivery: { distanceMeters: 0 },
            return: { distanceMeters: 0 },
          },
          rates: {
            ...standardRates,
            BOX_RENTAL_DAILY: tariff('BOX_RENTAL_DAILY', '0'),
            TRANSPORT_MINIMUM: tariff('TRANSPORT_MINIMUM', amount),
            BOX_DEPOSIT: tariff('BOX_DEPOSIT', amount),
          },
        }),
      );
      expect(result.delivery.exactAmount).toBe(amount);
      expect(result.return.exactAmount).toBe(amount);
      expect(result).toMatchObject({
        exactSubtotal,
        subtotal,
        requiredRefundableDeposit: {
          exactAmount: exactSubtotal,
          amount: subtotal,
        },
      });
    },
  );

  it('preserves a large valid deposit', () => {
    const result = calculateBoxRental(
      request({
        boxQuantity: 1,
        rates: {
          ...standardRates,
          BOX_DEPOSIT: tariff('BOX_DEPOSIT', '999999999999999.9949'),
        },
      }),
    );
    expect(result.requiredRefundableDeposit).toMatchObject({
      exactAmount: '999999999999999.9949',
      amount: '999999999999999.99',
    });
  });

  it('rejects service subtotal arithmetic overflow and deposit rounding overflow separately', () => {
    expectError(
      request({
        rates: {
          ...standardRates,
          BOX_RENTAL_DAILY: tariff('BOX_RENTAL_DAILY', '999999999999999'),
        },
      }),
      'AMOUNT_OVERFLOW',
      /subtotal/,
    );
    expectError(
      request({
        boxQuantity: 1,
        rates: {
          ...standardRates,
          BOX_DEPOSIT: tariff('BOX_DEPOSIT', '999999999999999.9950'),
        },
      }),
      'AMOUNT_OVERFLOW',
      /deposit/,
    );
  });
});

function transportFixture(
  type: 'TRANSPORT_DISTANCE' | 'TRANSPORT_MINIMUM',
  quantity: string,
  exactAmount: string,
) {
  const { rate } = standardRates[type];
  return {
    tariff: {
      rateType: type,
      rateId: rate.id,
      pricingUnit: rate.pricingUnit,
      appliedRate: rate.amount,
      scope: 'GENERAL',
      priority: 6,
    },
    quantity,
    exactAmount,
  };
}
