import { ConfigService } from '@nestjs/config';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { DEMO_SERVICE_TAX_CODE } from '../../demo/demo-tax-fixture.js';
import type { EntityManager } from 'typeorm';
import { describe, expect, it } from 'vitest';

import {
  DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION,
  DEVELOPMENT_QUOTE_TTL_MINUTES,
  DevelopmentQuoteIssuancePolicy,
} from './development-quote-issuance-policy.js';

const manager = {} as EntityManager;
const asOf = new Date('2026-12-04T10:00:00.000Z');

describe('DevelopmentQuoteIssuancePolicy', () => {
  it('uses the one-year development TTL and applies the temporary zero-tax treatment', async () => {
    const policy = new DevelopmentQuoteIssuancePolicy();

    const result = await policy.resolve(
      {
        serviceId: 3,
        asOf,
        chargeKinds: ['TRIP_BASE', 'DISTANCE', 'TRIP_BASE'],
      },
      manager,
    );

    expect(result.expiresAt.getTime()).toBe(
      asOf.getTime() + DEVELOPMENT_QUOTE_TTL_MINUTES * 60_000,
    );
    expect(result.rounding).toBe('DEVELOPMENT_HALF_UP');
    expect(result.taxByChargeKind).toEqual({
      TRIP_BASE: { classification: DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION },
      DISTANCE: { classification: DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION },
    });
    expect(
      Object.values(result.taxByChargeKind).every(
        (treatment) =>
          typeof treatment === 'object' &&
          treatment !== null &&
          'classification' in treatment &&
          treatment.classification === 'NON_TAXABLE',
      ),
    ).toBe(true);
    expect(asOf.toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it.each([true, false])(
    'applies the seeded tax only with the opt-in flag (%s)',
    async (enabled) => {
      const policy = new DevelopmentQuoteIssuancePolicy(
        new DemoCustomerFlowPolicy(
          new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: enabled }),
        ),
      );
      const result = await policy.resolve(
        { serviceId: 3, asOf, chargeKinds: ['TRIP_BASE', 'TEMPORARY_STORAGE'] },
        manager,
      );
      const expected = enabled
        ? { classification: 'TAXABLE', taxCode: DEMO_SERVICE_TAX_CODE }
        : { classification: 'NON_TAXABLE' };
      expect(result.taxByChargeKind).toEqual({
        TRIP_BASE: expected,
        TEMPORARY_STORAGE: expected,
      });
    },
  );

  it('rejects invalid service, timestamp and charge-kind inputs', async () => {
    const policy = new DevelopmentQuoteIssuancePolicy();

    await expect(
      policy.resolve(
        { serviceId: 0, asOf, chargeKinds: ['TRIP_BASE'] },
        manager,
      ),
    ).rejects.toMatchObject({ code: 'QUOTE_POLICY_INPUT_INVALID' });

    await expect(
      policy.resolve(
        {
          serviceId: 3,
          asOf: new Date(Number.NaN),
          chargeKinds: ['TRIP_BASE'],
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: 'QUOTE_POLICY_INPUT_INVALID' });

    await expect(
      policy.resolve({ serviceId: 3, asOf, chargeKinds: [] }, manager),
    ).rejects.toMatchObject({ code: 'QUOTE_POLICY_INPUT_INVALID' });

    await expect(
      policy.resolve({ serviceId: 3, asOf, chargeKinds: ['   '] }, manager),
    ).rejects.toMatchObject({ code: 'QUOTE_POLICY_INPUT_INVALID' });
  });

  it('does not expose the development policy in production', async () => {
    const policy = new DevelopmentQuoteIssuancePolicy();
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      await expect(
        policy.resolve(
          { serviceId: 3, asOf, chargeKinds: ['TRIP_BASE'] },
          manager,
        ),
      ).rejects.toMatchObject({
        code: 'QUOTE_POLICY_NOT_CONFIGURED',
      });
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  });
});
