import { describe, expect, it } from 'vitest';

import { ElevatorType } from '../../geography/constants/address.enums.js';
import { ServiceComponentCode as Component } from '../catalog/constants/service-component-code.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { calculateFullMoving } from './full-moving-calculator.js';
import type { FullMovingInput } from './full-moving-calculator.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

type Tariff = keyof FullMovingInput['rates'];

function tariff(type: Tariff, amount: string): ResolvedRate {
  const { scope } = getCommercialRateRule(type);
  return {
    priority: scope === 'GENERAL' ? 6 : scope === 'SERVICE' ? 4 : 2,
    scope,
    rate: {
      id: type + '-id',
      rateType: type,
      currencyCode: 'SYP',
      amount,
      pricingUnit: RATE_REGISTRY[type].units[0],
      packageId: scope === 'PACKAGE' ? 55 : null,
      serviceId: scope === 'SERVICE' ? 44 : null,
      deliveryZoneId: null,
      componentId: null,
      effectiveFrom: new Date(0),
      effectiveTo: null,
    },
  };
}

const rates = {
  PACKAGE_BASE: tariff('PACKAGE_BASE', '8000'),
  FULL_MOVING_EXTRA_BOX_DAY: tariff('FULL_MOVING_EXTRA_BOX_DAY', '20'),
  FULL_MOVING_EXTRA_TRIP: tariff('FULL_MOVING_EXTRA_TRIP', '1000'),
  FULL_MOVING_PACKING: tariff('FULL_MOVING_PACKING', '100'),
  FULL_MOVING_DISASSEMBLY: tariff('FULL_MOVING_DISASSEMBLY', '500'),
  FULL_MOVING_ASSEMBLY: tariff('FULL_MOVING_ASSEMBLY', '500'),
  FULL_MOVING_ARRANGEMENT: tariff('FULL_MOVING_ARRANGEMENT', '500'),
  TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '50'),
  FLOOR_NONE: tariff('FLOOR_NONE', '500'),
  FLOOR_PASSENGER: tariff('FLOOR_PASSENGER', '250'),
  FLOOR_FREIGHT: tariff('FLOOR_FREIGHT', '125'),
  BOX_DEPOSIT: tariff('BOX_DEPOSIT', '1500'),
  BOX_DAMAGE: tariff('BOX_DAMAGE', '1000'),
  BOX_LOSS: tariff('BOX_LOSS', '1500'),
};

const ground = { floorNo: 0, elevatorType: ElevatorType.NONE };
const baseRates = {
  PACKAGE_BASE: rates.PACKAGE_BASE,
  TRANSPORT_DISTANCE: rates.TRANSPORT_DISTANCE,
};

function request(overrides: Partial<FullMovingInput> = {}): FullMovingInput {
  return {
    service: { id: 44, slug: ServiceSlug.FULL_MOVING },
    package: {
      id: 55,
      code: 'HOME_MEDIUM',
      serviceId: 44,
      includedBoxes: 20,
      includedRentalDays: 3,
      includedTrips: 2,
      includesPacking: true,
      includesDisassembly: true,
      includesAssembly: false,
      includesArrangement: false,
    },
    boxQuantity: 25,
    billableRentalDays: 5,
    approvedTripCount: 3,
    route: { distanceMeters: 10000 },
    origin: { floorNo: 3, elevatorType: ElevatorType.NONE },
    destination: { floorNo: 2, elevatorType: ElevatorType.PASSENGER },
    selectedComponents: [
      Component.PACKING,
      Component.DISASSEMBLY,
      Component.ASSEMBLY,
    ],
    depositApplicability: 'REQUIRED',
    rates,
    ...overrides,
  };
}

function basic(overrides: Partial<FullMovingInput> = {}): FullMovingInput {
  return request({
    boxQuantity: 0,
    billableRentalDays: 0,
    approvedTripCount: 1,
    route: { distanceMeters: 0 },
    origin: ground,
    destination: ground,
    selectedComponents: [],
    depositApplicability: undefined,
    rates: baseRates,
    ...overrides,
  });
}

function expectError(input: FullMovingInput, code: string, message?: RegExp) {
  expect(() => calculateFullMoving(input)).toThrow(
    expect.objectContaining(
      message ? { code, message: expect.stringMatching(message) } : { code },
    ),
  );
}

describe('calculateFullMoving', () => {
  it('calculates the complete development example without double charging components or trips', () => {
    const input = request();
    const result = calculateFullMoving(input);
    expect(result).toMatchObject({
      currencyCode: 'SYP',
      service: input.service,
      package: input.package,
      boxDays: {
        boxQuantity: 25,
        billableRentalDays: 5,
        total: '125',
        included: '60',
        extra: '65',
      },
      trips: { approved: 3, included: 2, extra: 1 },
      distance: { meters: '10000', kilometers: '10' },
      origin: { billableFloors: 3 },
      destination: { billableFloors: 2 },
      components: [
        { code: 'PACKING', included: true, selected: true },
        { code: 'DISASSEMBLY', included: true, selected: true },
        { code: 'ASSEMBLY', included: false, selected: true },
        { code: 'ARRANGEMENT', included: false, selected: false },
      ],
      exactSubtotal: '18300',
      subtotal: '18300.00',
      requiredRefundableDeposit: {
        rateType: 'BOX_DEPOSIT',
        rateId: 'BOX_DEPOSIT-id',
        quantity: '25',
        exactAmount: '37500',
        amount: '37500.00',
      },
      settlementTariffs: {
        damage: { rateType: 'BOX_DAMAGE', appliedRate: '1000' },
        loss: { rateType: 'BOX_LOSS', appliedRate: '1500' },
      },
    });
    expect(
      result.charges.map(
        ({ kind, rateType, pricingUnit, quantity, exactAmount }) => [
          kind,
          rateType,
          pricingUnit,
          quantity,
          exactAmount,
        ],
      ),
    ).toEqual([
      ['PACKAGE_BASE', 'PACKAGE_BASE', 'FIXED', '1', '8000'],
      [
        'EXTRA_BOX_DAYS',
        'FULL_MOVING_EXTRA_BOX_DAY',
        'PER_UNIT_DAY',
        '65',
        '1300',
      ],
      ['EXTRA_TRIPS', 'FULL_MOVING_EXTRA_TRIP', 'PER_TRIP', '1', '1000'],
      ['DISTANCE', 'TRANSPORT_DISTANCE', 'PER_KM', '30', '1500'],
      ['ORIGIN_FLOORS', 'FLOOR_NONE', 'PER_UNIT', '9', '4500'],
      ['DESTINATION_FLOORS', 'FLOOR_PASSENGER', 'PER_UNIT', '6', '1500'],
      ['ASSEMBLY', 'FULL_MOVING_ASSEMBLY', 'FIXED', '1', '500'],
    ]);
    for (const charge of result.charges) {
      expect(charge.rateId).toBe(rates[charge.rateType].rate.id);
      expect(charge.appliedRate).toBe(rates[charge.rateType].rate.amount);
    }
  });

  it('charges only the package price when allowances cover usage and travel is zero', () => {
    const result = calculateFullMoving(basic());
    expect(result).toMatchObject({
      trips: { approved: 1, included: 1, extra: 0 },
      subtotal: '8000.00',
      requiredRefundableDeposit: null,
      settlementTariffs: null,
    });
    expect(
      result.charges.map(({ kind, exactAmount }) => [kind, exactAmount]),
    ).toEqual([
      ['PACKAGE_BASE', '8000'],
      ['DISTANCE', '0'],
    ]);
  });

  it.each([
    [20, 3, '60', '60', '0'],
    [2, 1, '2', '2', '0'],
    [25, 3, '75', '60', '15'],
    [20, 5, '100', '60', '40'],
    [25, 5, '125', '60', '65'],
  ])(
    'covers %i boxes for %i days without overlapping extra box-day charges',
    (boxQuantity, billableRentalDays, total, included, extra) => {
      const result = calculateFullMoving(
        basic({
          boxQuantity,
          billableRentalDays,
          depositApplicability: 'NOT_APPLICABLE',
          rates: {
            ...baseRates,
            FULL_MOVING_EXTRA_BOX_DAY: rates.FULL_MOVING_EXTRA_BOX_DAY,
          },
        }),
      );
      expect(result.boxDays).toMatchObject({ total, included, extra });
      expect(
        result.charges
          .filter(({ kind }) => kind === 'EXTRA_BOX_DAYS')
          .map(({ quantity }) => quantity),
      ).toEqual(extra === '0' ? [] : [extra]);
      if (extra === '0') expect(result.subtotal).toBe('8000.00');
    },
  );

  it('accepts zero allowances and charges uncovered usage once', () => {
    const result = calculateFullMoving(
      basic({
        package: {
          ...request().package,
          includedBoxes: 0,
          includedRentalDays: 0,
          includedTrips: 0,
        },
        boxQuantity: 3,
        billableRentalDays: 2,
        depositApplicability: 'NOT_APPLICABLE',
        rates,
      }),
    );
    expect(result.boxDays).toMatchObject({ included: '0', extra: '6' });
    expect(result.trips).toEqual({ approved: 1, included: 0, extra: 1 });
    expect(result.subtotal).toBe('9120.00');
  });

  it('applies distance and independent floor tariffs to included and extra trips alike', () => {
    const result = calculateFullMoving(
      basic({
        approvedTripCount: 3,
        route: { distanceMeters: 1000 },
        origin: { floorNo: -2, elevatorType: ElevatorType.FREIGHT },
        destination: { floorNo: 0, elevatorType: ElevatorType.PASSENGER },
        rates,
      }),
    );
    expect(result.charges.slice(-3)).toMatchObject([
      { kind: 'EXTRA_TRIPS', quantity: '1' },
      { kind: 'DISTANCE', quantity: '3', exactAmount: '150' },
      {
        kind: 'ORIGIN_FLOORS',
        rateType: 'FLOOR_FREIGHT',
        quantity: '6',
        exactAmount: '750',
      },
    ]);
  });

  it('charges packing once per box and each selected nonincluded fixed component once', () => {
    const result = calculateFullMoving(
      basic({
        package: {
          ...request().package,
          includesPacking: false,
          includesDisassembly: false,
        },
        selectedComponents: [
          Component.PACKING,
          Component.DISASSEMBLY,
          Component.ASSEMBLY,
          Component.ARRANGEMENT,
          Component.ARRANGEMENT,
        ],
        boxQuantity: 5,
        billableRentalDays: 2,
        depositApplicability: 'NOT_APPLICABLE',
        rates,
      }),
    );
    expect(result.charges.slice(2)).toMatchObject([
      { kind: 'PACKING', quantity: '5', exactAmount: '500' },
      { kind: 'DISASSEMBLY', quantity: '1', exactAmount: '500' },
      { kind: 'ASSEMBLY', quantity: '1', exactAmount: '500' },
      { kind: 'ARRANGEMENT', quantity: '1', exactAmount: '500' },
    ]);
    expect(result.subtotal).toBe('10000.00');
  });

  it('omits included, unselected, and zero-box packing tariffs when they cannot produce charges', () => {
    const input = basic({
      package: { ...request().package, includesPacking: false },
      selectedComponents: [Component.PACKING, Component.DISASSEMBLY],
    });
    expect(calculateFullMoving(input).charges.map(({ kind }) => kind)).toEqual([
      'PACKAGE_BASE',
      'DISTANCE',
    ]);
  });

  it.each([
    'PACKAGE_BASE',
    'FULL_MOVING_EXTRA_BOX_DAY',
    'FULL_MOVING_EXTRA_TRIP',
    'TRANSPORT_DISTANCE',
    'FLOOR_NONE',
    'FLOOR_PASSENGER',
    'FULL_MOVING_ASSEMBLY',
    'BOX_DEPOSIT',
    'BOX_DAMAGE',
    'BOX_LOSS',
  ] as const)('rejects missing required %s', (type) => {
    expectError(
      request({ rates: { ...rates, [type]: undefined } }),
      'RATE_MISSING',
      new RegExp(type),
    );
  });

  it.each([
    [Component.PACKING, 'FULL_MOVING_PACKING'],
    [Component.DISASSEMBLY, 'FULL_MOVING_DISASSEMBLY'],
    [Component.ASSEMBLY, 'FULL_MOVING_ASSEMBLY'],
    [Component.ARRANGEMENT, 'FULL_MOVING_ARRANGEMENT'],
  ] as const)(
    'requires the selected, nonincluded %s tariff',
    (component, type) => {
      expectError(
        basic({
          package: {
            ...request().package,
            includesPacking: false,
            includesDisassembly: false,
          },
          selectedComponents: [component],
          boxQuantity: 1,
          billableRentalDays: 1,
          depositApplicability: 'NOT_APPLICABLE',
        }),
        'RATE_MISSING',
        new RegExp(type),
      );
    },
  );

  it.each([0, -1, 0.5, 2_147_483_648])(
    'rejects invalid package ID %s',
    (id) => {
      expectError(
        basic({ package: { ...request().package, id } }),
        'PACKAGE_INVALID',
      );
    },
  );

  it('rejects an invalid package allowance, wrong owning service, and an incompatible package rate', () => {
    expectError(
      basic({ package: { ...request().package, includedTrips: -1 } }),
      'PACKAGE_INVALID',
    );
    expectError(
      basic({ package: { ...request().package, serviceId: 43 } }),
      'PACKAGE_OWNERSHIP_INVALID',
    );
    expectError(
      basic({ package: { ...request().package, id: 56 } }),
      'RATE_INCOMPATIBLE',
      /PACKAGE_BASE/,
    );
  });

  it.each([-1, 1.5, 2_147_483_648])(
    'rejects invalid box and rental quantities %s',
    (value) => {
      expectError(basic({ boxQuantity: value }), 'QUANTITY_INVALID');
      expectError(basic({ billableRentalDays: value }), 'QUANTITY_INVALID');
    },
  );

  it.each([0, -1, 0.5, 2_147_483_648])(
    'rejects invalid approved trip count %s',
    (approvedTripCount) => {
      expectError(basic({ approvedTripCount }), 'TRIP_COUNT_INVALID');
    },
  );

  it.each([undefined, -1, NaN, Infinity, '0'])(
    'rejects an invalid or missing road measurement %s',
    (distanceMeters) => {
      expectError(
        basic({ route: { distanceMeters: distanceMeters as number } }),
        'DISTANCE_INVALID',
      );
    },
  );

  it('rejects invalid floor, elevator and optional component facts', () => {
    expectError(
      basic({ origin: { ...ground, floorNo: 201 } }),
      'FLOOR_INVALID',
    );
    expectError(
      basic({
        destination: { ...ground, elevatorType: 'OTHER' as ElevatorType },
      }),
      'ELEVATOR_INVALID',
    );
    expectError(
      basic({
        selectedComponents: [Component.TEMPORARY_STORAGE as Component.ASSEMBLY],
      }),
      'COMPONENT_INVALID',
    );
  });

  it.each([
    { serviceId: 33 },
    { rateType: 'FURNITURE_TRIP_BASE' },
    { pricingUnit: 'PER_TRIP' },
    { currencyCode: 'USD' },
    { deliveryZoneId: 1 },
    { componentId: 1 },
    { packageId: 55 },
  ])('rejects incompatible floor tariff facts %j', (overrides) => {
    const floor = rates.FLOOR_NONE;
    expectError(
      request({
        rates: {
          ...rates,
          FLOOR_NONE: { ...floor, rate: { ...floor.rate, ...overrides } },
        },
      }),
      'RATE_INCOMPATIBLE',
    );
  });

  it('requires a trusted applicability decision when boxes are used and keeps settlement separate', () => {
    expectError(
      request({ depositApplicability: undefined }),
      'DEPOSIT_APPLICABILITY_INVALID',
    );
    expectError(
      basic({ depositApplicability: 'REQUIRED' }),
      'DEPOSIT_APPLICABILITY_INVALID',
    );
    const without = calculateFullMoving(
      request({
        depositApplicability: 'NOT_APPLICABLE',
        rates: {
          ...rates,
          BOX_DEPOSIT: undefined,
          BOX_DAMAGE: undefined,
          BOX_LOSS: undefined,
        },
      }),
    );
    expect(without).toMatchObject({
      subtotal: '18300.00',
      requiredRefundableDeposit: null,
      settlementTariffs: null,
    });
  });

  it('preserves explicit zero in every applicable tariff', () => {
    const zeroRates = Object.fromEntries(
      (Object.keys(rates) as Tariff[]).map((type) => [
        type,
        tariff(type, '0.0000'),
      ]),
    );
    expect(calculateFullMoving(request({ rates: zeroRates }))).toMatchObject({
      exactSubtotal: '0',
      subtotal: '0.00',
      requiredRefundableDeposit: { amount: '0.00' },
    });
  });

  it('retains exact fractional road distances and rounds only after summing', () => {
    const result = calculateFullMoving(
      basic({
        route: { distanceMeters: 1234.56789 },
        approvedTripCount: 2,
        rates: {
          PACKAGE_BASE: tariff('PACKAGE_BASE', '0.005'),
          TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0.1234'),
        },
      }),
    );
    expect(result.charges[1]).toMatchObject({
      quantity: '2.46913578',
      exactAmount: '0.304691355252',
    });
    expect(result).toMatchObject({
      exactSubtotal: '0.309691355252',
      subtotal: '0.31',
    });
  });

  it.each([
    ['0.0049', '0.00'],
    ['0.005', '0.01'],
    ['999999999999999.9949', '999999999999999.99'],
  ])('rounds %s half up with the existing amount range', (amount, subtotal) => {
    expect(
      calculateFullMoving(
        basic({
          rates: { ...baseRates, PACKAGE_BASE: tariff('PACKAGE_BASE', amount) },
        }),
      ).subtotal,
    ).toBe(subtotal);
  });

  it('rejects independently overflowing service subtotal and deposit', () => {
    expectError(
      basic({
        rates: {
          ...baseRates,
          PACKAGE_BASE: tariff('PACKAGE_BASE', '999999999999999.995'),
        },
      }),
      'AMOUNT_OVERFLOW',
      /subtotal/,
    );
    expectError(
      request({
        rates: {
          ...rates,
          BOX_DEPOSIT: tariff('BOX_DEPOSIT', '999999999999999'),
        },
      }),
      'AMOUNT_OVERFLOW',
      /deposit/,
    );
  });
});
