import { describe, expect, it } from 'vitest';

import { PRICING_UNITS, RATE_REGISTRY } from './rate-registry.js';
import {
  type RateCandidate,
  type RateLookup,
  RateResolutionError,
  resolveRate,
} from './rate-resolver.js';

const start = new Date('2026-01-01T00:00:00Z');
const end = new Date('2026-02-01T00:00:00Z');
const lookup: RateLookup = {
  rateType: 'TRANSPORT_DISTANCE',
  currencyCode: 'SYP',
  serviceId: 10,
  packageId: 20,
  packageOwnership: { id: 20, serviceId: 10 },
  deliveryZoneId: 30,
  asOf: start,
};

function candidate(overrides: Partial<RateCandidate> = {}): RateCandidate {
  return {
    id: 'rate',
    rateType: lookup.rateType,
    currencyCode: lookup.currencyCode,
    componentId: null,
    serviceId: null,
    packageId: null,
    deliveryZoneId: null,
    amount: '123.4567',
    pricingUnit: 'PER_KM',
    effectiveFrom: start,
    effectiveTo: null,
    ...overrides,
  };
}

function expectError(
  request: RateLookup,
  rates: readonly RateCandidate[],
  code: RateResolutionError['code'],
): void {
  expect(() => resolveRate(request, rates)).toThrow(
    expect.objectContaining({ name: 'RateResolutionError', code }),
  );
}

describe('rate registry', () => {
  it('declares the ERD units and the documented package base restriction', () => {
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
    expect(RATE_REGISTRY.PACKAGE_BASE).toEqual({
      units: ['FIXED'],
      scopes: ['PACKAGE'],
      component: 'forbidden',
    });
  });
});

describe('resolveRate', () => {
  const precedence = [
    { scope: 'PACKAGE', key: { packageId: 20, deliveryZoneId: 30 } },
    { scope: 'PACKAGE', key: { packageId: 20 } },
    { scope: 'SERVICE', key: { serviceId: 10, deliveryZoneId: 30 } },
    { scope: 'SERVICE', key: { serviceId: 10 } },
    { scope: 'GENERAL', key: { deliveryZoneId: 30 } },
    { scope: 'GENERAL', key: {} },
  ] as const;
  const rankedRates = precedence.map(({ key }, i) =>
    candidate({ ...key, id: `rate-${i + 1}` }),
  );

  it.each(precedence.map(({ scope }, index) => ({ scope, index })))(
    'resolves $scope at index $index ahead of every lower priority',
    ({ scope, index }) => {
      const rates = rankedRates.slice(index).reverse();
      expect(resolveRate(lookup, rates)).toEqual({
        rate: rankedRates[index],
        scope,
        priority: index + 1,
      });
    },
  );

  it('ignores an unrelated zone, service, package and rate type', () => {
    const global = candidate();
    expect(
      resolveRate(lookup, [
        candidate({ deliveryZoneId: 31 }),
        candidate({ serviceId: 11 }),
        candidate({ packageId: 21 }),
        candidate({ rateType: 'TRANSPORT_MINIMUM', packageId: 20 }),
        global,
      ]).rate,
    ).toBe(global);
  });

  it('skips all zoned rates when the request lacks a zone', () => {
    expect(
      resolveRate({ ...lookup, deliveryZoneId: undefined }, rankedRates),
    ).toEqual({ rate: rankedRates[1], scope: 'PACKAGE', priority: 2 });
  });

  it('uses general scope when neither a service nor a package is requested', () => {
    const { rateType, currencyCode, asOf } = lookup;
    expect(resolveRate({ rateType, currencyCode, asOf }, rankedRates)).toEqual({
      rate: rankedRates[5],
      scope: 'GENERAL',
      priority: 6,
    });
  });

  it('matches effectiveFrom inclusively', () => {
    const future = candidate({ packageId: 20, effectiveFrom: end });
    const global = candidate();
    expect(resolveRate(lookup, [future, global]).rate).toBe(global);
    expect(resolveRate({ ...lookup, asOf: end }, [future, global]).rate).toBe(
      future,
    );
  });

  it('excludes the end instant and resolves an adjacent replacement', () => {
    const old = candidate({ effectiveTo: end });
    const next = candidate({ id: 'next', effectiveFrom: end });
    expect(
      resolveRate({ ...lookup, asOf: new Date(end.getTime() - 1) }, [old, next])
        .rate,
    ).toBe(old);
    expect(resolveRate({ ...lookup, asOf: end }, [old, next]).rate).toBe(next);
  });

  it('keeps a null end effective beyond the start', () => {
    const open = candidate();
    expect(resolveRate({ ...lookup, asOf: end }, [open]).rate).toBe(open);
  });

  it.each([
    { effectiveFrom: new Date(NaN) },
    { effectiveTo: new Date(NaN) },
    { effectiveTo: start },
    { effectiveFrom: end, effectiveTo: start },
  ])('fails closed on an invalid relevant interval (%o)', (dates) => {
    expectError(
      lookup,
      [candidate({ ...dates, packageId: 20 }), candidate()],
      'RATE_WINNER_INVALID',
    );
  });

  it.each([
    new Date(NaN),
    start.toISOString(),
    start.getTime(),
    null,
    undefined,
    {},
  ])('rejects invalid and non-Date as-of values (%o)', (asOf) => {
    expectError({ ...lookup, asOf: asOf as Date }, [], 'RATE_AS_OF_INVALID');
  });

  it.each([
    { effectiveFrom: start.toISOString() },
    { effectiveFrom: null },
    { effectiveTo: end.toISOString() },
    { effectiveTo: end.getTime() },
    { effectiveTo: undefined },
  ])(
    'rejects a matching non-Date effective bound without falling back (%o)',
    (bounds) => {
      const invalid = {
        ...candidate({ packageId: 20 }),
        ...bounds,
      } as unknown as RateCandidate;
      expectError(lookup, [candidate(), invalid], 'RATE_WINNER_INVALID');
    },
  );

  it('falls back after a valid higher-priority rate expires', () => {
    const expired = candidate({ packageId: 20, effectiveTo: end });
    const global = candidate();
    expect(resolveRate({ ...lookup, asOf: end }, [expired, global]).rate).toBe(
      global,
    );
  });

  it('reports a missing match for empty and entirely expired candidate pools', () => {
    expectError(lookup, [], 'RATE_MISSING');
    expectError(
      { ...lookup, asOf: end },
      [candidate({ effectiveTo: end })],
      'RATE_MISSING',
    );
  });

  it('rejects equal-priority candidates even when one has the wrong unit', () => {
    expectError(
      lookup,
      [
        candidate({ packageId: 20 }),
        candidate({ packageId: 20, pricingUnit: 'PER_TRIP', id: 'other' }),
        candidate(),
      ],
      'RATE_AMBIGUOUS',
    );
  });

  it('ignores lower-priority conflicts when a higher-priority winner exists', () => {
    const winner = candidate({ packageId: 20 });
    expect(
      resolveRate(lookup, [
        candidate(),
        candidate({ id: 'bad-lower', effectiveTo: new Date(NaN) }),
        winner,
      ]).rate,
    ).toBe(winner);
  });

  it('does not fall back when the winner lacks an identity', () => {
    expectError(
      lookup,
      [candidate({ id: '', packageId: 20 }), candidate()],
      'RATE_WINNER_INVALID',
    );
  });

  it('rejects an incompatible winning pricing unit without falling back', () => {
    expectError(
      lookup,
      [candidate({ pricingUnit: 'PER_TRIP', packageId: 20 }), candidate()],
      'RATE_UNIT_INCOMPATIBLE',
    );
  });

  it('rejects a row claiming package and service scope at the same time', () => {
    expectError(
      lookup,
      [candidate({ serviceId: 10, packageId: 20 }), candidate()],
      'RATE_SCOPE_INVALID',
    );
  });

  it('accepts the maximum PostgreSQL integer for all four foreign keys', () => {
    const id = 2_147_483_647;
    const request = {
      ...lookup,
      serviceId: id,
      packageId: id,
      componentId: id,
      deliveryZoneId: id,
      packageOwnership: { id, serviceId: id },
    };
    const rate = candidate({
      packageId: id,
      componentId: id,
      deliveryZoneId: id,
    });
    expect(resolveRate(request, [rate])).toEqual({
      rate,
      scope: 'PACKAGE',
      priority: 1,
    });
  });

  it.each(['serviceId', 'packageId', 'deliveryZoneId', 'componentId'] as const)(
    'validates the PostgreSQL integer range for %s',
    (field) => {
      const code =
        field === 'componentId'
          ? 'RATE_COMPONENT_INVALID'
          : 'RATE_SCOPE_INVALID';
      for (const id of [0, -1, 1.5, 2_147_483_648]) {
        expectError({ ...lookup, [field]: id }, [candidate()], code);
      }
    },
  );

  it.each([
    { packageOwnership: undefined },
    { packageOwnership: { id: 21, serviceId: 10 } },
    { packageOwnership: { id: 20, serviceId: 11 } },
    { serviceId: null },
  ])(
    'requires trusted ownership even if a general fallback exists (%o)',
    (scope) => {
      expectError(
        { ...lookup, ...scope },
        [candidate()],
        'RATE_PACKAGE_OWNERSHIP_INVALID',
      );
    },
  );

  it.each(['0', '0.0000', '999999999999999.9999'])(
    'returns the exact decimal string %s',
    (amount) => {
      expect(resolveRate(lookup, [candidate({ amount })]).rate.amount).toBe(
        amount,
      );
    },
  );

  it.each([
    '',
    '-1',
    '+1',
    'NaN',
    'Infinity',
    '1e3',
    '.1',
    '1.',
    ' 1',
    '1\n',
    '0.00001',
    '1000000000000000',
  ])(
    'rejects malformed or out-of-range amount %j without falling back',
    (amount) => {
      expectError(
        lookup,
        [candidate({ packageId: 20, amount }), candidate()],
        'RATE_AMOUNT_INVALID',
      );
    },
  );

  it('matches exact currency without converting or falling back across currencies', () => {
    const usd = candidate({ currencyCode: 'USD', packageId: 20 });
    const syp = candidate();
    expectError(lookup, [usd], 'RATE_MISSING');
    expect(resolveRate(lookup, [usd, syp]).rate).toBe(syp);
  });

  it('rejects a USD request even when a USD candidate matches', () => {
    expectError(
      { ...lookup, currencyCode: 'USD' },
      [candidate({ currencyCode: 'USD' })],
      'RATE_CURRENCY_INVALID',
    );
  });

  it.each(['EUR', 'ZZZ', 'syp', 'SY', 'SYP ', '123'])(
    'rejects invalid currency %j',
    (currencyCode) => {
      expectError(
        { ...lookup, currencyCode },
        [candidate()],
        'RATE_CURRENCY_INVALID',
      );
    },
  );

  it('matches exact component bindings and does not fall back to componentless', () => {
    const requested = { ...lookup, componentId: 40 };
    const exact = candidate({ componentId: 40 });
    const wrong = candidate({ componentId: 41, packageId: 20 });
    const componentless = candidate({ packageId: 20 });
    expect(resolveRate(requested, [componentless, exact, wrong]).rate).toBe(
      exact,
    );
    expectError(requested, [componentless, wrong], 'RATE_MISSING');
    expect(resolveRate(lookup, [componentless, exact, wrong]).rate).toBe(
      componentless,
    );
    expectError({ ...lookup, componentId: 0 }, [], 'RATE_COMPONENT_INVALID');
  });

  describe('PACKAGE_BASE', () => {
    const request = { ...lookup, rateType: 'PACKAGE_BASE' } as const;
    const base = candidate({
      rateType: 'PACKAGE_BASE',
      packageId: 20,
      pricingUnit: 'FIXED',
    });

    it('resolves a componentless fixed package rate', () => {
      expect(resolveRate(request, [base]).rate).toBe(base);
    });

    it('requires package scope', () => {
      expectError(
        { ...request, packageId: null },
        [base],
        'RATE_SCOPE_INVALID',
      );
      expectError(
        request,
        [{ ...base, packageId: null }],
        'RATE_SCOPE_INVALID',
      );
    });

    it('forbids component bindings', () => {
      const bound = { ...base, componentId: 40 };
      expectError(
        { ...request, componentId: 40 },
        [bound],
        'RATE_COMPONENT_INVALID',
      );
      expectError(request, [bound], 'RATE_MISSING');
    });

    it('requires FIXED', () => {
      expectError(
        request,
        [{ ...base, pricingUnit: 'PER_TRIP' }],
        'RATE_UNIT_INCOMPATIBLE',
      );
    });
  });
});
