import { describe, expect, it } from 'vitest';

import { ElevatorType } from '../../geography/constants/address.enums.js';
import type {
  PricingCalculationResult,
  TaxCalculationResult,
} from '../pricing/pricing.service.js';
import { buildFurnitureQuoteLines } from './furniture-quote-lines.js';

type FurnitureResult = Extract<
  PricingCalculationResult,
  { serviceSlug: 'furniture-moving' }
>;
type TaxLine = Extract<
  TaxCalculationResult['lines'][number],
  { classification: 'TAXABLE' }
>;

const asOf = '2026-12-04T10:00:00.000Z';
const floor = {
  floorNo: 0,
  billableFloors: 0,
  elevatorType: ElevatorType.NONE,
};

function priced(amount: string, subtotal: string): FurnitureResult {
  return {
    serviceSlug: 'furniture-moving',
    asOf,
    rateSources: [
      {
        scope: 'SERVICE',
        priority: 4,
        rate: {
          id: 'base-rate',
          rateType: 'FURNITURE_TRIP_BASE',
          pricingUnit: 'PER_TRIP',
          amount,
          currencyCode: 'SYP',
          serviceId: 1,
          packageId: null,
          deliveryZoneId: null,
          componentId: null,
          effectiveFrom: new Date(asOf),
          effectiveTo: null,
        },
      },
    ],
    breakdown: {
      service: { id: 1, slug: 'furniture-moving' },
      currencyCode: 'SYP',
      tripCount: 1,
      distance: { meters: '0', kilometers: '0' },
      origin: floor,
      destination: floor,
      exactSubtotal: amount,
      subtotal,
      charges: [
        {
          kind: 'TRIP_BASE',
          rateType: 'FURNITURE_TRIP_BASE',
          rateId: 'base-rate',
          pricingUnit: 'PER_TRIP',
          quantity: '1',
          appliedRate: amount,
          exactAmount: amount,
        },
      ],
    },
  };
}

function tax(
  targetLineId: string,
  exactTaxAmount: string,
  roundedTaxAmount: string,
): TaxLine {
  return {
    targetLineId,
    exactTaxAmount,
    roundedTaxAmount,
    kind: 'SERVICE',
    classification: 'TAXABLE',
    exactTaxableBase: '0.05',
    taxCode: 'TEST',
    taxRateId: 'tax-rate',
    appliedPercentage: '10.0000',
    effectivePeriod: { fromEpochMicros: '0', toEpochMicros: null },
  };
}

describe('Furniture quote financial lines', () => {
  it('retains explicit configured zero tax as a sourced TAX line', () => {
    const quote = priced('0.05', '0.05');
    const result = buildFurnitureQuoteLines(
      'quote',
      quote,
      [{ id: 'base', charge: quote.breakdown.charges[0] }],
      {
        currencyCode: 'SYP',
        asOf,
        lines: [{ ...tax('base', '0', '0.00'), appliedPercentage: '0.0000' }],
      },
    );
    expect(result).toMatchObject({
      subtotal: '0.0500',
      taxTotal: '0.0000',
      serviceTotal: '0.0500',
      lines: [
        { id: 'base', lineTotal: '0.0500', priceRateId: 'base-rate' },
        { lineTotal: '0.0000', taxRateId: 'tax-rate', targetLineId: 'base' },
      ],
    });
  });

  it('requires an allocation policy when exact service lines do not reconcile to the rounded subtotal', () => {
    const quote = priced('0.0040', '0.00');
    expect(() =>
      buildFurnitureQuoteLines(
        'quote',
        quote,
        [{ id: 'base', charge: quote.breakdown.charges[0] }],
        {
          currencyCode: 'SYP',
          asOf,
          lines: [
            {
              targetLineId: 'base',
              kind: 'SERVICE',
              classification: 'NON_TAXABLE',
            },
          ],
        },
      ),
    ).toThrow(
      expect.objectContaining({ code: 'QUOTE_ROUNDING_POLICY_REQUIRED' }),
    );
  });

  it('rejects line-rounded taxes that differ from rounding the exact tax aggregate once', () => {
    const quote = priced('0.05', '0.10');
    const charge = quote.breakdown.charges[0];
    expect(() =>
      buildFurnitureQuoteLines(
        'quote',
        quote,
        [
          { id: 'a', charge },
          { id: 'b', charge },
        ],
        {
          currencyCode: 'SYP',
          asOf,
          lines: [tax('a', '0.005', '0.01'), tax('b', '0.005', '0.01')],
        },
      ),
    ).toThrow(
      expect.objectContaining({ code: 'QUOTE_ROUNDING_POLICY_REQUIRED' }),
    );
  });
});
