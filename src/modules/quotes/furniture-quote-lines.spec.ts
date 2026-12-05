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

type FurnitureCharge =
  FurnitureResult['breakdown']['charges'][number];

const asOf = '2026-12-04T10:00:00.000Z';

const floor = {
  floorNo: 0,
  billableFloors: 0,
  elevatorType: ElevatorType.NONE,
};

function priced(
  amount: string,
  subtotal: string,
): FurnitureResult {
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

function pricedWithCharges(
  charges: FurnitureResult['breakdown']['charges'],
  exactSubtotal: string,
  subtotal: string,
): FurnitureResult {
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
          amount: '0.0001',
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
      exactSubtotal,
      subtotal,
      charges,
    },
  };
}

function baseCharge(
  quantity: string,
  exactAmount: string,
): FurnitureCharge {
  return {
    kind: 'TRIP_BASE',
    rateType: 'FURNITURE_TRIP_BASE',
    rateId: 'base-rate',
    pricingUnit: 'PER_TRIP',
    quantity,
    appliedRate: '0.0001',
    exactAmount,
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
    effectivePeriod: {
      fromEpochMicros: '0',
      toEpochMicros: null,
    },
  };
}

describe('Furniture quote financial lines', () => {
  it('retains explicit configured zero tax as a sourced TAX line', () => {
    const quote = priced('0.05', '0.05');

    const result = buildFurnitureQuoteLines(
      'quote',
      quote,
      [
        {
          id: 'base',
          charge: quote.breakdown.charges[0],
        },
      ],
      {
        currencyCode: 'SYP',
        asOf,
        lines: [
          {
            ...tax('base', '0', '0.00'),
            appliedPercentage: '0.0000',
          },
        ],
      },
    );

    expect(result).toMatchObject({
      subtotal: '0.0500',
      taxTotal: '0.0000',
      serviceTotal: '0.0500',
      lines: [
        {
          id: 'base',
          lineTotal: '0.0500',
          priceRateId: 'base-rate',
        },
        {
          lineTotal: '0.0000',
          taxRateId: 'tax-rate',
          targetLineId: 'base',
        },
      ],
    });
  });

  it('allocates rounding differences using proportional largest remainder', () => {
    const quote = pricedWithCharges(
      [
        baseCharge('20.1', '0.00201'),
        baseCharge('78.9', '0.00789'),
      ],
      '0.00990',
      '0.01',
    );

    const result = buildFurnitureQuoteLines(
      'quote',
      quote,
      [
        {
          id: 'a',
          charge: quote.breakdown.charges[0],
        },
        {
          id: 'b',
          charge: quote.breakdown.charges[1],
        },
      ],
      {
        currencyCode: 'SYP',
        asOf,
        lines: [
          {
            targetLineId: 'a',
            kind: 'SERVICE',
            classification: 'NON_TAXABLE',
          },
          {
            targetLineId: 'b',
            kind: 'SERVICE',
            classification: 'NON_TAXABLE',
          },
        ],
      },
    );

    expect(result.subtotal).toBe('0.0100');

    expect(
      result.lines.map((line) => line.lineTotal),
    ).toEqual([
      '0.0020',
      '0.0080',
    ]);

    expect(result.lines[0].calculationSnapshot).toMatchObject({
      exact_amount: '0.00201',
      rounding: {
        method: 'PROPORTIONAL_LARGEST_REMAINDER',
        allocated_line_total: '0.0020',
        adjustment: '-0.00001',
      },
    });

    expect(result.lines[1].calculationSnapshot).toMatchObject({
      exact_amount: '0.00789',
      rounding: {
        method: 'PROPORTIONAL_LARGEST_REMAINDER',
        allocated_line_total: '0.0080',
        adjustment: '0.00011',
      },
    });

    const persistedTotal = result.lines.reduce(
      (total, line) => total + Number(line.lineTotal),
      0,
    );

    expect(persistedTotal).toBeCloseTo(0.01, 10);
  });

  it('supports a rounded-down zero subtotal without losing the exact amount', () => {
    const quote = priced('0.0040', '0.00');

    const result = buildFurnitureQuoteLines(
      'quote',
      quote,
      [
        {
          id: 'base',
          charge: quote.breakdown.charges[0],
        },
      ],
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
    );

    expect(result).toMatchObject({
      subtotal: '0.0000',
      taxTotal: '0.0000',
      serviceTotal: '0.0000',
    });

    expect(result.lines[0]).toMatchObject({
      lineTotal: '0.0000',
      calculationSnapshot: {
        exact_amount: '0.0040',
        rounding: {
          method: 'PROPORTIONAL_LARGEST_REMAINDER',
          allocated_line_total: '0.0000',
          adjustment: '-0.004',
        },
      },
    });
  });

  it('sums independently rounded tax lines without aggregate re-rounding', () => {
    const quote = pricedWithCharges(
      [
        baseCharge('500', '0.05'),
        baseCharge('500', '0.05'),
      ],
      '0.10',
      '0.10',
    );

    const result = buildFurnitureQuoteLines(
      'quote',
      quote,
      [
        {
          id: 'a',
          charge: quote.breakdown.charges[0],
        },
        {
          id: 'b',
          charge: quote.breakdown.charges[1],
        },
      ],
      {
        currencyCode: 'SYP',
        asOf,
        lines: [
          tax('a', '0.005', '0.01'),
          tax('b', '0.005', '0.01'),
        ],
      },
    );

    expect(result).toMatchObject({
      subtotal: '0.1000',
      taxTotal: '0.0200',
      serviceTotal: '0.1200',
    });

    expect(
      result.lines.map((line) => line.lineTotal),
    ).toEqual([
      '0.0500',
      '0.0500',
      '0.0100',
      '0.0100',
    ]);
  });

  it('rejects exact service charges that do not match Pricing exact subtotal', () => {
    const quote = pricedWithCharges(
      [
        baseCharge('20', '0.002'),
      ],
      '0.003',
      '0.00',
    );

    expect(() =>
      buildFurnitureQuoteLines(
        'quote',
        quote,
        [
          {
            id: 'base',
            charge: quote.breakdown.charges[0],
          },
        ],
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
      expect.objectContaining({
        code: 'QUOTE_PRICING_MISMATCH',
      }),
    );
  });
});