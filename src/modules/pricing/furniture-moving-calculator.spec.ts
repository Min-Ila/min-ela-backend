import { describe, expect, it } from 'vitest';

import { ElevatorType } from '../../geography/constants/address.enums.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { calculateFurnitureMoving } from './furniture-moving-calculator.js';
import type { FurnitureMovingInput } from './furniture-moving-calculator.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

type Tariff = keyof FurnitureMovingInput['rates'];

function tariff(type: Tariff, amount: string): ResolvedRate {
  const general = type === 'TRANSPORT_DISTANCE';
  return {
    priority: general ? 6 : 4,
    scope: general ? 'GENERAL' : 'SERVICE',
    rate: {
      id: type + '-id',
      rateType: type,
      pricingUnit: RATE_REGISTRY[type].units[0],
      currencyCode: 'SYP',
      serviceId: general ? null : 42,
      packageId: null,
      deliveryZoneId: null,
      componentId: null,
      amount,
      effectiveFrom: new Date('2026-01-01'),
      effectiveTo: null,
    },
  };
}

function input(
  overrides: Partial<FurnitureMovingInput> = {},
): FurnitureMovingInput {
  return {
    service: { id: 42, slug: ServiceSlug.FURNITURE_MOVING },
    trips: { flow: 'SINGLE_TRIP', count: 1 },
    route: { distanceMeters: 10_000 },
    origin: { floorNo: 0, elevatorType: ElevatorType.NONE },
    destination: { floorNo: 0, elevatorType: ElevatorType.PASSENGER },
    rates: {
      FURNITURE_TRIP_BASE: tariff('FURNITURE_TRIP_BASE', '1000'),
      TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '50'),
    },
    ...overrides,
  };
}

describe('calculateFurnitureMoving', () => {
  it('calculates one trip with ground floors and only the base and distance tariffs', () => {
    const request = input();
    expect(calculateFurnitureMoving(request)).toMatchObject({
      currencyCode: 'SYP',
      service: request.service,
      tripCount: 1,
      distance: { meters: '10000', kilometers: '10' },
      origin: { billableFloors: 0 },
      destination: { billableFloors: 0 },
      charges: [{ kind: 'TRIP_BASE' }, { kind: 'DISTANCE' }],
      exactSubtotal: '1500',
      subtotal: '1500.00',
    });
  });

  it('reproduces the documented consultation example and the complete charge breakdown', () => {
    const result = calculateFurnitureMoving(
      input({
        trips: { flow: 'CONSULTATION', approvedCount: 3 },
        origin: { floorNo: 3, elevatorType: ElevatorType.NONE },
        destination: { floorNo: 2, elevatorType: ElevatorType.PASSENGER },
        rates: {
          ...input().rates,
          FLOOR_NONE: tariff('FLOOR_NONE', '500'),
          FLOOR_PASSENGER: tariff('FLOOR_PASSENGER', '250'),
        },
      }),
    );
    expect(result.tripCount).toBe(3);
    expect(result.exactSubtotal).toBe('10500');
    expect(result.subtotal).toBe('10500.00');
    expect(result.charges).toEqual([
      {
        kind: 'TRIP_BASE',
        rateType: 'FURNITURE_TRIP_BASE',
        rateId: 'FURNITURE_TRIP_BASE-id',
        pricingUnit: 'PER_TRIP',
        quantity: '3',
        appliedRate: '1000',
        exactAmount: '3000',
      },
      {
        kind: 'DISTANCE',
        rateType: 'TRANSPORT_DISTANCE',
        rateId: 'TRANSPORT_DISTANCE-id',
        pricingUnit: 'PER_KM',
        quantity: '30',
        appliedRate: '50',
        exactAmount: '1500',
      },
      {
        kind: 'ORIGIN_FLOORS',
        rateType: 'FLOOR_NONE',
        rateId: 'FLOOR_NONE-id',
        pricingUnit: 'PER_UNIT',
        quantity: '9',
        appliedRate: '500',
        exactAmount: '4500',
      },
      {
        kind: 'DESTINATION_FLOORS',
        rateType: 'FLOOR_PASSENGER',
        rateId: 'FLOOR_PASSENGER-id',
        pricingUnit: 'PER_UNIT',
        quantity: '6',
        appliedRate: '250',
        exactAmount: '1500',
      },
    ]);
  });

  it.each(['origin', 'destination'] as const)(
    'uses absolute basement floors at %s and omits the other ground-floor charge',
    (side) => {
      const result = calculateFurnitureMoving(
        input({
          [side]: { floorNo: -10, elevatorType: ElevatorType.FREIGHT },
          rates: {
            ...input().rates,
            FLOOR_FREIGHT: tariff('FLOOR_FREIGHT', '9'),
          },
        }),
      );
      expect(result[side]).toEqual({
        floorNo: -10,
        elevatorType: ElevatorType.FREIGHT,
        billableFloors: 10,
      });
      expect(result.charges).toHaveLength(3);
      expect(result.charges[2]).toMatchObject({
        rateType: 'FLOOR_FREIGHT',
        quantity: '10',
        exactAmount: '90',
      });
      expect(result.subtotal).toBe('1590.00');
    },
  );

  it('accepts explicit zero rates and confirmed zero distance', () => {
    const result = calculateFurnitureMoving(
      input({
        route: { distanceMeters: 0 },
        origin: { floorNo: 200, elevatorType: ElevatorType.NONE },
        rates: {
          FURNITURE_TRIP_BASE: tariff('FURNITURE_TRIP_BASE', '0'),
          TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0'),
          FLOOR_NONE: tariff('FLOOR_NONE', '0.0000'),
        },
      }),
    );
    expect(result.distance.kilometers).toBe('0');
    expect(result.charges.map(({ exactAmount }) => exactAmount)).toEqual([
      '0',
      '0',
      '0',
    ]);
    expect(result.subtotal).toBe('0.00');
  });

  it.each([undefined, -1, Infinity, NaN, '0'])(
    'rejects invalid road distance %s',
    (distanceMeters) => {
      expect(() =>
        calculateFurnitureMoving(
          input({ route: { distanceMeters: distanceMeters as number } }),
        ),
      ).toThrow(expect.objectContaining({ code: 'DISTANCE_INVALID' }));
    },
  );

  it.each(['FURNITURE_TRIP_BASE', 'TRANSPORT_DISTANCE', 'FLOOR_NONE'] as const)(
    'requires %s when applicable',
    (type) => {
      const rates = { ...input().rates, FLOOR_NONE: tariff('FLOOR_NONE', '0') };
      delete rates[type];
      expect(() =>
        calculateFurnitureMoving(
          input({
            rates,
            route: { distanceMeters: 0 },
            origin: { floorNo: 1, elevatorType: ElevatorType.NONE },
          }),
        ),
      ).toThrow(expect.objectContaining({ code: 'RATE_MISSING' }));
    },
  );

  it.each([
    { rateType: 'TRANSPORT_MINIMUM' },
    { pricingUnit: 'PER_KM' },
    { currencyCode: 'USD' },
    { serviceId: null },
    { serviceId: 43 },
    { packageId: 1 },
    { componentId: 1 },
    { deliveryZoneId: 1 },
    { id: '' },
  ])('rejects incompatible resolved tariff facts %j', (overrides) => {
    const base = tariff('FURNITURE_TRIP_BASE', '1');
    expect(() =>
      calculateFurnitureMoving(
        input({
          rates: {
            ...input().rates,
            FURNITURE_TRIP_BASE: {
              ...base,
              rate: { ...base.rate, ...overrides },
            },
          },
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'RATE_INCOMPATIBLE' }));
  });

  it('rejects incompatible claimed scope and invalid persisted amount', () => {
    expect(() =>
      calculateFurnitureMoving(
        input({
          rates: {
            ...input().rates,
            TRANSPORT_DISTANCE: {
              ...tariff('TRANSPORT_DISTANCE', '1'),
              scope: 'SERVICE',
            },
          },
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'RATE_INCOMPATIBLE' }));
    expect(() =>
      calculateFurnitureMoving(
        input({
          rates: {
            ...input().rates,
            TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0.00001'),
          },
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'RATE_AMOUNT_INVALID' }));
  });

  it.each([0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid consultation trip count %s',
    (approvedCount) => {
      expect(() =>
        calculateFurnitureMoving(
          input({ trips: { flow: 'CONSULTATION', approvedCount } }),
        ),
      ).toThrow(expect.objectContaining({ code: 'TRIP_COUNT_INVALID' }));
    },
  );

  it('rejects a multi-trip single-trip request', () => {
    expect(() =>
      calculateFurnitureMoving(
        input({ trips: { flow: 'SINGLE_TRIP', count: 2 as 1 } }),
      ),
    ).toThrow(expect.objectContaining({ code: 'TRIP_COUNT_INVALID' }));
  });

  it.each([-11, 201, 0.5, NaN])('rejects invalid floor %s', (floorNo) => {
    expect(() =>
      calculateFurnitureMoving(
        input({ origin: { floorNo, elevatorType: ElevatorType.NONE } }),
      ),
    ).toThrow(expect.objectContaining({ code: 'FLOOR_INVALID' }));
  });

  it('rejects an invalid elevator even at ground floor', () => {
    expect(() =>
      calculateFurnitureMoving(
        input({
          destination: { floorNo: 0, elevatorType: 'OTHER' as ElevatorType },
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'ELEVATOR_INVALID' }));
  });

  it('rejects a non-Furniture service and an invalid service identifier', () => {
    for (const service of [
      {
        id: 42,
        slug: ServiceSlug.FULL_MOVING as unknown as typeof ServiceSlug.FURNITURE_MOVING,
      },
      { id: 0, slug: ServiceSlug.FURNITURE_MOVING },
    ]) {
      expect(() => calculateFurnitureMoving(input({ service }))).toThrow(
        expect.objectContaining({ code: 'SERVICE_INVALID' }),
      );
    }
  });

  it('retains the fractional kilometers and exact computed charge', () => {
    const result = calculateFurnitureMoving(
      input({
        route: { distanceMeters: 1234.56789 },
        rates: {
          FURNITURE_TRIP_BASE: tariff('FURNITURE_TRIP_BASE', '0'),
          TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', '0.1234'),
        },
      }),
    );
    expect(result.distance).toEqual({
      meters: '1234.56789',
      kilometers: '1.23456789',
    });
    expect(result.charges[1].exactAmount).toBe('0.152345677626');
    expect(result.subtotal).toBe('0.15');
  });

  it('handles a route expressed in scientific notation by JavaScript', () => {
    const result = calculateFurnitureMoving(
      input({ route: { distanceMeters: 1e-7 } }),
    );
    expect(result.distance.kilometers).toBe('0.0000000001');
    expect(result.charges[1].exactAmount).toBe('0.000000005');
  });

  it.each([
    ['0.0024', '0.0048', '0.00'],
    ['0.0025', '0.005', '0.01'],
    ['0.0026', '0.0052', '0.01'],
  ])(
    'rounds half-up once after summing exact amounts at rate %s',
    (amount, exactSubtotal, subtotal) => {
      const result = calculateFurnitureMoving(
        input({
          route: { distanceMeters: 1000 },
          rates: {
            FURNITURE_TRIP_BASE: tariff('FURNITURE_TRIP_BASE', amount),
            TRANSPORT_DISTANCE: tariff('TRANSPORT_DISTANCE', amount),
          },
        }),
      );
      expect(result.charges.map((charge) => charge.exactAmount)).toEqual([
        amount,
        amount,
      ]);
      expect(result).toMatchObject({ exactSubtotal, subtotal });
    },
  );

  it('preserves a large valid amount through rounding', () => {
    const result = calculateFurnitureMoving(
      input({
        route: { distanceMeters: 0 },
        rates: {
          ...input().rates,
          FURNITURE_TRIP_BASE: tariff(
            'FURNITURE_TRIP_BASE',
            '999999999999999.9949',
          ),
        },
      }),
    );
    expect(result.exactSubtotal).toBe('999999999999999.9949');
    expect(result.subtotal).toBe('999999999999999.99');
  });

  it.each([
    ['999999999999999.9950', 1],
    ['500000000000000', 2],
  ])(
    'rejects subtotal overflow for %s across %i trips',
    (amount, approvedCount) => {
      expect(() =>
        calculateFurnitureMoving(
          input({
            route: { distanceMeters: 0 },
            trips: { flow: 'CONSULTATION', approvedCount },
            rates: {
              ...input().rates,
              FURNITURE_TRIP_BASE: tariff('FURNITURE_TRIP_BASE', amount),
            },
          }),
        ),
      ).toThrow(expect.objectContaining({ code: 'AMOUNT_OVERFLOW' }));
    },
  );
});
