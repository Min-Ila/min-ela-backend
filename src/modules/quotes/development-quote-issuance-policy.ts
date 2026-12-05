import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { DEMO_SERVICE_TAX_CODE } from '../../demo/demo-tax-fixture.js';
import type { QuoteIssuancePolicy } from './furniture-quote.contract.js';

/**
 * Temporary development-only quote policy.
 *
 * The one-year TTL, half-up rounding marker and NON_TAXABLE treatment are
 * development fixtures only. Opted-in customer demos use a seeded illustrative
 * tax rate. Otherwise NON_TAXABLE lets the frontend exercise the full
 * quote flow with a zero tax total while Finance policy is pending. It is not
 * an approved tax exemption or production tax decision.
 */
export const DEVELOPMENT_QUOTE_TTL_MINUTES = 525_600;
export const DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION = 'NON_TAXABLE' as const;

const millisecondsPerMinute = 60_000;
const maximumIntegerId = 2_147_483_647;

@Injectable()
export class DevelopmentQuoteIssuancePolicy implements QuoteIssuancePolicy {
  constructor(@Optional() private readonly demo?: DemoCustomerFlowPolicy) {}

  async resolve(
    input: {
      readonly serviceId: number;
      readonly asOf: Date;
      readonly chargeKinds: readonly string[];
    },
    _manager: EntityManager,
  ) {
    if (process.env.NODE_ENV === 'production') {
      throw new BusinessException(
        'QUOTE_POLICY_NOT_CONFIGURED',
        'Production quote issuance requires Finance-approved expiry, rounding ' +
          'and tax policy',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    let asOfMilliseconds: number;
    try {
      asOfMilliseconds = Date.prototype.getTime.call(input.asOf);
    } catch {
      asOfMilliseconds = Number.NaN;
    }

    if (
      !Number.isInteger(input.serviceId) ||
      input.serviceId < 1 ||
      input.serviceId > maximumIntegerId ||
      !Number.isFinite(asOfMilliseconds) ||
      !Array.isArray(input.chargeKinds) ||
      input.chargeKinds.length === 0 ||
      input.chargeKinds.some(
        (kind) => typeof kind !== 'string' || !kind.trim() || kind.length > 50,
      )
    ) {
      throw new BusinessException(
        'QUOTE_POLICY_INPUT_INVALID',
        'A valid service, calculation instant and charge-kind list are required',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const expiresAt = new Date(
      asOfMilliseconds + DEVELOPMENT_QUOTE_TTL_MINUTES * millisecondsPerMinute,
    );

    if (
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= asOfMilliseconds
    ) {
      throw new BusinessException(
        'QUOTE_EXPIRY_INVALID',
        'The development quote expiry is outside the supported date range',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // The opted-in flow uses a real, seeded rate through PricingService.
    // Outside it, preserve the existing zero-tax development contract.
    const treatment = this.demo?.isEnabled()
      ? { classification: 'TAXABLE' as const, taxCode: DEMO_SERVICE_TAX_CODE }
      : { classification: DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION };
    const taxByChargeKind = Object.fromEntries(
      [...new Set(input.chargeKinds)].map((kind) => [kind, treatment]),
    );

    return {
      expiresAt,
      rounding: 'DEVELOPMENT_HALF_UP' as const,
      taxByChargeKind,
    };
  }
}
