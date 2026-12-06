import { describe, expect, it } from 'vitest';

import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { calculateBoxRentalMoving } from './box-rental-moving-calculator.js';
import type { BoxRentalMovingInput } from './box-rental-moving-calculator.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

type Tariff = keyof BoxRentalMovingInput['rates'];

function tariff(type: Tariff, amount: string): ResolvedRate {
  const packing = type === 'COMPANY_PACKING_PER_BOX';
  return {
    priority: packing ? 4 : 6,
    scope: packing ? 'SERVICE' : 'GENERAL',
    rate: {
      id: type + '-id',
      rateType: type,
      pricingUnit: RATE_REGISTRY[type].units[0],
      currencyCode: 'SYP',
      serviceId: packing ? 21 : null,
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
const rates = {
  BOX_RENTAL_DAILY: tariff('BOX_RENTAL_DAILY', '20'),
  TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '50'),
  TRANSPORT_MINIMUM: tariff('TRANSPORT_MINIMUM', '500'),
  BOX_DEPOSIT: tariff('BOX_DEPOSIT', '1500'),
  BOX_DAMAGE: tariff('BOX_DAMAGE', '1000'),
  BOX_LOSS: tariff('BOX_LOSS', '1500'),
  COMPANY_PACKING_PER_BOX: tariff('COMPANY_PACKING_PER_BOX', '100'),
};

function request(
  overrides: Partial<BoxRentalMovingInput> = {},
): BoxRentalMovingInput {
  return {
    service: { id: 21, slug: ServiceSlug.BOX_RENTAL_MOVING },
    boxQuantity: 20,
    timing: {
      mode: 'ESTIMATE',
      plannedDeliveryStart: start,
      agreedReturnWindowEnd: end,
    },
    safeVehicleCapacity: 6,
    packingByCompany: true,
    routes: {
      delivery: { distanceMeters: 4000 },
      moving: { distanceMeters: 10000 },
      return: { distanceMeters: 15000 },
    },
    rates,
    ...overrides,
  };
}

function expectError(
  overrides: Partial<BoxRentalMovingInput>,
  code: string,
  message?: RegExp,
) {
  expect(() => calculateBoxRentalMoving(request(overrides))).toThrow(
    expect.objectContaining(
      message ? { code, message: expect.stringMatching(message) } : { code },
    ),
  );
}

describe('calculateBoxRentalMoving', () => {
  it('calculates the approved example with only the documented charges and settlement facts', () => {
    const result = calculateBoxRentalMoving(request());
    expect(result).toMatchObject({
      currencyCode: 'SYP',
      service: request().service,
      boxQuantity: 20,
      timing: {
        mode: 'ESTIMATE',
        deliveryStart: start.toISOString(),
        agreedReturnWindowEnd: end.toISOString(),
        billableDays: 5,
      },
      safeVehicleCapacity: 6,
      tripsPerStage: 4,
      totalStageTrips: 12,
      rental: {
        tariff: {
          rateId: 'BOX_RENTAL_DAILY-id',
          pricingUnit: 'PER_UNIT_DAY',
          appliedRate: '20',
          scope: 'GENERAL',
        },
        quantity: '100',
        exactAmount: '2000',
      },
      delivery: {
        distance: { kilometers: '4' },
        tariff: { rateId: 'TRANSPORT_MINIMUM-id', pricingUnit: 'PER_TRIP' },
        quantity: '4',
        exactAmount: '2000',
        distanceCharge: { quantity: '16', exactAmount: '800' },
        minimumCharge: { quantity: '4', exactAmount: '2000' },
      },
      moving: {
        distance: { kilometers: '10' },
        tariff: { rateId: 'TRANSPORT_DISTANCE-id', pricingUnit: 'PER_KM' },
        quantity: '40',
        exactAmount: '2000',
        minimumCharge: { exactAmount: '2000' },
      },
      return: {
        distance: { kilometers: '15' },
        tariff: { rateId: 'TRANSPORT_DISTANCE-id' },
        quantity: '60',
        exactAmount: '3000',
      },
      packing: {
        byCompany: true,
        charge: {
          tariff: {
            rateId: 'COMPANY_PACKING_PER_BOX-id',
            pricingUnit: 'PER_UNIT',
            appliedRate: '100',
            scope: 'SERVICE',
          },
          quantity: '20',
          exactAmount: '2000',
        },
      },
      exactTransportationFee: '7000',
      exactSubtotal: '11000',
      subtotal: '11000.00',
      requiredRefundableDeposit: {
        tariff: { rateType: 'BOX_DEPOSIT' },
        quantity: '20',
        exactAmount: '30000',
        amount: '30000.00',
      },
      settlementTariffs: {
        damage: { rateId: 'BOX_DAMAGE-id', appliedRate: '1000' },
        loss: { rateId: 'BOX_LOSS-id', appliedRate: '1500' },
      },
    });
    expect(Object.keys(result).sort()).toEqual(
      [
        'boxQuantity',
        'currencyCode',
        'delivery',
        'exactSubtotal',
        'exactTransportationFee',
        'moving',
        'packing',
        'rental',
        'requiredRefundableDeposit',
        'return',
        'safeVehicleCapacity',
        'service',
        'settlementTariffs',
        'subtotal',
        'timing',
        'totalStageTrips',
        'tripsPerStage',
      ].sort(),
    );
  });

  it.each([
    [1, 1],
    [6, 1],
    [7, 2],
    [20, 4],
  ])('derives trips for %i boxes as %i per stage', (boxQuantity, trips) => {
    const input = { ...request({ boxQuantity }), tripCount: 99 };
    const result = calculateBoxRentalMoving(input);
    expect(result.tripsPerStage).toBe(trips);
    expect(result.totalStageTrips).toBe(3 * trips);
    for (const stage of [result.delivery, result.moving, result.return]) {
      expect(stage.minimumCharge.quantity).toBe(String(trips));
    }
  });

  it('uses the trusted capacity instead of a built-in value', () => {
    expect(
      calculateBoxRentalMoving(request({ safeVehicleCapacity: 4 }))
        .tripsPerStage,
    ).toBe(5);
  });

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid capacity %s',
    (safeVehicleCapacity) => {
      expectError({ safeVehicleCapacity }, 'CAPACITY_INVALID');
    },
  );

  it.each([0, -1, 2.5, 2_147_483_648])(
    'rejects invalid box quantity %s',
    (boxQuantity) => {
      expectError({ boxQuantity }, 'BOX_QUANTITY_INVALID');
    },
  );

  it.each([
    [3_600_000, 1],
    [86_400_000, 1],
    [86_400_001, 2],
  ])('bills %i elapsed milliseconds as %i days', (elapsed, days) => {
    const timing = {
      mode: 'ESTIMATE',
      plannedDeliveryStart: start,
      agreedReturnWindowEnd: new Date(start.getTime() + elapsed),
    } as const;
    expect(
      calculateBoxRentalMoving(request({ timing })).timing.billableDays,
    ).toBe(days);
  });

  it('uses actual delivery start and agreed end in final calculation', () => {
    const timing = {
      mode: 'FINAL',
      actualDeliveryStart: new Date(end.getTime() - 86_400_000),
      agreedReturnWindowEnd: end,
      actualReturnAt: new Date(end.getTime() + 1),
    } as const;
    expect(calculateBoxRentalMoving(request({ timing })).timing).toMatchObject({
      mode: 'FINAL',
      billableDays: 1,
      elapsedMilliseconds: '86400000',
    });
    expectError(
      { timing: { ...timing, actualDeliveryStart: new Date(NaN) } },
      'TIMING_INVALID',
    );
    expectError(
      { timing: { ...timing, actualDeliveryStart: end } },
      'DURATION_INVALID',
    );
  });

  it.each(['delivery', 'moving', 'return'] as const)(
    'rejects a missing or invalid %s route explicitly',
    (stage) => {
      for (const route of [
        undefined,
        { distanceMeters: -1 },
        { distanceMeters: Infinity },
      ]) {
        expectError(
          { routes: { ...request().routes, [stage]: route } },
          'DISTANCE_INVALID',
          new RegExp(stage, 'i'),
        );
      }
    },
  );

  it('charges every trip independently in all stages with confirmed zero distances', () => {
    const zero = { distanceMeters: 0 };
    const result = calculateBoxRentalMoving(
      request({
        boxQuantity: 7,
        routes: { delivery: zero, moving: zero, return: zero },
      }),
    );
    for (const stage of [result.delivery, result.moving, result.return]) {
      expect(stage).toMatchObject({
        tariff: { rateType: 'TRANSPORT_MINIMUM' },
        quantity: '2',
        exactAmount: '1000',
      });
    }
    expect(result.exactTransportationFee).toBe('3000');
  });

  it('self packing uses no packing tariff, even if an unused rate was supplied', () => {
    const selfPacking = {
      packingByCompany: false,
      rates: { ...rates, COMPANY_PACKING_PER_BOX: undefined },
    };
    expect(calculateBoxRentalMoving(request(selfPacking))).toMatchObject({
      packing: { byCompany: false, charge: null },
      subtotal: '9000.00',
    });
    const unused = {
      ...rates.COMPANY_PACKING_PER_BOX,
      scope: 'GENERAL' as const,
    };
    expect(
      calculateBoxRentalMoving(
        request({
          packingByCompany: false,
          rates: { ...rates, COMPANY_PACKING_PER_BOX: unused },
        }),
      ).subtotal,
    ).toBe('9000.00');
  });

  it('requires a boolean packing choice', () => {
    expectError(
      { packingByCompany: 'true' as unknown as boolean },
      'PACKING_INVALID',
    );
  });

  it.each(Object.keys(rates) as Tariff[])(
    'requires %s when company packing is selected',
    (type) => {
      expectError(
        { rates: { ...rates, [type]: undefined } },
        'RATE_MISSING',
        new RegExp(type),
      );
    },
  );

  it.each([
    { rateType: 'BOX_RENTAL_DAILY' },
    { pricingUnit: 'PER_TRIP' },
    { currencyCode: 'USD' },
    { serviceId: 99 },
    { serviceId: null },
    { deliveryZoneId: 1 },
    { componentId: 1 },
    { packageId: 1 },
  ])('rejects incompatible packing tariff %j', (overrides) => {
    const packing = rates.COMPANY_PACKING_PER_BOX;
    expectError(
      {
        rates: {
          ...rates,
          COMPANY_PACKING_PER_BOX: {
            ...packing,
            rate: { ...packing.rate, ...overrides },
          },
        },
      },
      'RATE_INCOMPATIBLE',
    );
  });

  it('rejects general packing scope and service-scoped daily rental', () => {
    expectError(
      {
        rates: {
          ...rates,
          COMPANY_PACKING_PER_BOX: {
            ...rates.COMPANY_PACKING_PER_BOX,
            scope: 'GENERAL',
          },
        },
      },
      'RATE_INCOMPATIBLE',
    );
    expectError(
      {
        rates: {
          ...rates,
          BOX_RENTAL_DAILY: { ...rates.BOX_RENTAL_DAILY, scope: 'SERVICE' },
        },
      },
      'RATE_INCOMPATIBLE',
    );
  });

  it('rejects consumption by an unrelated service', () => {
    expectError(
      {
        service: {
          id: 21,
          slug: ServiceSlug.FURNITURE_MOVING as unknown as typeof ServiceSlug.BOX_RENTAL_MOVING,
        },
      },
      'SERVICE_INVALID',
    );
  });

  it('preserves explicit zero rates, including company packing, deposit and settlement', () => {
    const zeroRates = Object.fromEntries(
      (Object.keys(rates) as Tariff[]).map((type) => [
        type,
        tariff(type, '0.0000'),
      ]),
    );
    expect(
      calculateBoxRentalMoving(request({ rates: zeroRates })),
    ).toMatchObject({
      subtotal: '0.00',
      packing: { byCompany: true, charge: { exactAmount: '0' } },
      requiredRefundableDeposit: { amount: '0.00' },
      settlementTariffs: {
        damage: { appliedRate: '0.0000' },
        loss: { appliedRate: '0.0000' },
      },
    });
  });

  it('preserves fractional kilometer charges across trips and rounds only the totals', () => {
    const result = calculateBoxRentalMoving(
      request({
        boxQuantity: 7,
        packingByCompany: false,
        routes: {
          delivery: { distanceMeters: 1234.56789 },
          moving: { distanceMeters: 17 },
          return: { distanceMeters: 0 },
        },
        rates: {
          ...rates,
          BOX_RENTAL_DAILY: tariff('BOX_RENTAL_DAILY', '0'),
          TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0.1234'),
          TRANSPORT_MINIMUM: tariff('TRANSPORT_MINIMUM', '0'),
          BOX_DEPOSIT: tariff('BOX_DEPOSIT', '0.0008'),
        },
      }),
    );
    expect(result.delivery).toMatchObject({
      quantity: '2.46913578',
      exactAmount: '0.304691355252',
    });
    expect(result.moving.exactAmount).toBe('0.0041956');
    expect(result.return.exactAmount).toBe('0');
    expect(result).toMatchObject({
      exactSubtotal: '0.308886955252',
      subtotal: '0.31',
      requiredRefundableDeposit: { exactAmount: '0.0056', amount: '0.01' },
    });
  });

  it.each([
    ['0.0002', '0.004', '0.00'],
    ['0.0003', '0.006', '0.01'],
  ])(
    'rounds a packing-only subtotal once for a rate of %s',
    (amount, exactSubtotal, subtotal) => {
      const zeroRates = Object.fromEntries(
        (Object.keys(rates) as Tariff[]).map((type) => [
          type,
          tariff(type, '0'),
        ]),
      );
      expect(
        calculateBoxRentalMoving(
          request({
            rates: {
              ...zeroRates,
              COMPANY_PACKING_PER_BOX: tariff(
                'COMPANY_PACKING_PER_BOX',
                amount,
              ),
            },
          }),
        ),
      ).toMatchObject({ exactSubtotal, subtotal });
    },
  );

  it('rejects service subtotal and deposit overflow independently', () => {
    expectError(
      {
        rates: {
          ...rates,
          COMPANY_PACKING_PER_BOX: tariff(
            'COMPANY_PACKING_PER_BOX',
            '999999999999999',
          ),
        },
      },
      'AMOUNT_OVERFLOW',
      /subtotal/,
    );
    expectError(
      {
        boxQuantity: 1,
        rates: {
          ...rates,
          BOX_DEPOSIT: tariff('BOX_DEPOSIT', '999999999999999.9950'),
        },
      },
      'AMOUNT_OVERFLOW',
      /deposit/,
    );
  });
});
