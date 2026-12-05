import { randomUUID } from 'node:crypto';

import { HttpStatus } from '@nestjs/common';
import type { QueryDeepPartialEntity } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import type {
  PricingCalculationResult,
  TaxCalculationResult,
} from '../pricing/pricing.service.js';
import type { RateType, PricingUnit } from '../pricing/rate-registry.js';
import type { QuoteLineEntity } from './entities/quote-line.entity.js';
import { DEMO_SERVICE_TAX_CODE } from '../../demo/demo-tax-fixture.js';
import type { DemoStorageTarget } from './demo-storage-price.js';
import { QuoteLineSource, QuoteLineType } from './quote.enums.js';

type FurnitureResult = Extract<
  PricingCalculationResult,
  { serviceSlug: typeof ServiceSlug.FURNITURE_MOVING }
>;

type Charge = FurnitureResult['breakdown']['charges'][number];
export interface QuoteCharge {
  readonly kind: string;
  readonly rateType: RateType;
  readonly rateId: string;
  readonly pricingUnit: PricingUnit;
  readonly quantity: string;
  readonly appliedRate: string;
  readonly exactAmount: string;
  readonly context?: Record<string, string | number | boolean | null>;
}
type PricedService = Pick<PricingCalculationResult, 'asOf' | 'rateSources'> & {
  breakdown: { exactSubtotal: string; subtotal: string };
};

function decimal(value: string) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    throw new BusinessException(
      'QUOTE_AMOUNT_INVALID',
      'Pricing returned an invalid exact decimal',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  const [whole, fraction = ''] = value.split('.');

  return {
    digits: BigInt(whole + fraction),
    scale: fraction.length,
  };
}

export function quoteMoney(digits: bigint): string {
  if (digits < 0n || digits >= 10n ** 19n) {
    throw new BusinessException(
      'QUOTE_AMOUNT_OVERFLOW',
      'Quote total exceeds the persisted monetary range',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  const amount = digits.toString().padStart(5, '0');

  return amount.slice(0, -4) + '.' + amount.slice(-4);
}

export function asFourDecimals(value: string): bigint | null {
  const { digits, scale } = decimal(value);

  if (scale <= 4) {
    return digits * 10n ** BigInt(4 - scale);
  }

  const factor = 10n ** BigInt(scale - 4);

  return digits % factor === 0n ? digits / factor : null;
}

function formatSignedDecimal(digits: bigint, scale: number): string {
  const negative = digits < 0n;
  const absolute = negative ? -digits : digits;

  if (scale === 0) {
    return (negative ? '-' : '') + absolute.toString();
  }

  const padded = absolute.toString().padStart(scale + 1, '0');
  const whole = padded.slice(0, -scale);
  const fraction = padded.slice(-scale).replace(/0+$/, '');

  return (negative ? '-' : '') + whole + (fraction ? '.' + fraction : '');
}

function pricingMismatch(message: string): never {
  throw new BusinessException(
    'QUOTE_PRICING_MISMATCH',
    message,
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

export interface LineTarget {
  readonly id: string;
  readonly charge: QuoteCharge;
}

interface ServiceAllocation {
  readonly amount: bigint;
  readonly adjustment: string;
}

/**
 * Allocates Pricing's rounded subtotal proportionally across service lines.
 *
 * Uses the largest-remainder method to guarantee that:
 * - Every persisted service line has four decimal places.
 * - The sum of persisted service lines equals Pricing's subtotal.
 * - Original exact amounts remain available for auditing.
 */
function allocateServiceAmounts(
  pricing: PricedService,
  targets: readonly LineTarget[],
  targetSubtotal: bigint,
): ServiceAllocation[] {
  if (targets.length === 0) {
    pricingMismatch('Pricing returned no service charges');
  }

  const values = targets.map(({ charge }) => decimal(charge.exactAmount));

  const exactScale = Math.max(...values.map(({ scale }) => scale));

  const exactDigits = values.map(
    ({ digits, scale }) => digits * 10n ** BigInt(exactScale - scale),
  );

  const exactTotal = exactDigits.reduce((total, amount) => total + amount, 0n);

  // Verify that the individual exact charges match Pricing's exact subtotal.
  const declaredExactSubtotal = decimal(pricing.breakdown.exactSubtotal);

  const comparisonScale = Math.max(exactScale, declaredExactSubtotal.scale);

  const calculatedExactTotal =
    exactTotal * 10n ** BigInt(comparisonScale - exactScale);

  const declaredExactTotal =
    declaredExactSubtotal.digits *
    10n ** BigInt(comparisonScale - declaredExactSubtotal.scale);

  if (calculatedExactTotal !== declaredExactTotal) {
    pricingMismatch(
      'Exact service charges do not match Pricing exact subtotal',
    );
  }

  if (exactTotal === 0n) {
    if (targetSubtotal !== 0n) {
      pricingMismatch(
        'A non-zero subtotal cannot be allocated across zero-value charges',
      );
    }

    return targets.map(() => ({
      amount: 0n,
      adjustment: '0',
    }));
  }

  // Calculate each proportional share using integer arithmetic.
  const allocations = exactDigits.map((amount, index) => {
    const numerator = targetSubtotal * amount;

    return {
      index,
      amount: numerator / exactTotal,
      remainder: numerator % exactTotal,
    };
  });

  const allocatedTotal = allocations.reduce(
    (total, allocation) => total + allocation.amount,
    0n,
  );

  const remaining = targetSubtotal - allocatedTotal;

  // Largest-remainder allocation can leave at most one unit per line.
  if (remaining < 0n || remaining > BigInt(allocations.length)) {
    pricingMismatch('Unable to reconcile rounded service amounts');
  }

  const remainderOrder = [...allocations].sort((left, right) => {
    if (left.remainder === right.remainder) {
      return left.index - right.index;
    }

    return left.remainder > right.remainder ? -1 : 1;
  });

  for (let index = 0; index < Number(remaining); index += 1) {
    allocations[remainderOrder[index].index].amount += 1n;
  }

  // Record the difference between each original exact amount and
  // its allocated four-decimal persisted amount.
  const adjustmentScale = Math.max(exactScale, 4);

  return allocations.map(({ index, amount }) => {
    const allocatedAtScale = amount * 10n ** BigInt(adjustmentScale - 4);

    const originalAtScale =
      exactDigits[index] * 10n ** BigInt(adjustmentScale - exactScale);

    return {
      amount,
      adjustment: formatSignedDecimal(
        allocatedAtScale - originalAtScale,
        adjustmentScale,
      ),
    };
  });
}

const descriptions: Record<string, string> = {
  PACKAGE_BASE: 'Full Moving package',
  EXTRA_BOX_DAYS: 'Additional box rental days',
  EXTRA_TRIPS: 'Additional moving trips',
  PACKING: 'Additional packing',
  DISASSEMBLY: 'Additional disassembly',
  ASSEMBLY: 'Additional assembly',
  ARRANGEMENT: 'Additional arrangement',
  TRIP_BASE: 'Furniture Moving trip base',
  DISTANCE: 'Road distance',
  ORIGIN_FLOORS: 'Pickup floor charge',
  DESTINATION_FLOORS: 'Drop-off floor charge',
  BOX_RENTAL: 'Box rental',
  BOX_DELIVERY: 'Box delivery transportation',
  BOX_MOVING: 'Box moving transportation',
  BOX_RETURN: 'Box return transportation',
  BOX_PACKING: 'Company packing',
};

export function buildFurnitureQuoteLines(
  quoteId: string,
  pricing: FurnitureResult,
  targets: readonly { readonly id: string; readonly charge: Charge }[],
  tax: TaxCalculationResult,
) {
  return buildRateQuoteLines(quoteId, pricing, targets, tax, {
    distance: pricing.breakdown.distance,
    trip_count: pricing.breakdown.tripCount,
    origin: pricing.breakdown.origin,
    destination: pricing.breakdown.destination,
  });
}

export function buildRateQuoteLines(
  quoteId: string,
  pricing: PricedService,
  targets: readonly LineTarget[],
  tax: TaxCalculationResult,
  details: Record<string, unknown>,
  storage?: DemoStorageTarget,
): {
  lines: QueryDeepPartialEntity<QuoteLineEntity>[];
  subtotal: string;
  taxTotal: string;
  serviceTotal: string;
} {
  const sources = new Map(
    pricing.rateSources.map((source) => [source.rate.id, source]),
  );

  const taxByTarget = new Map(
    tax.lines.map((result) => [result.targetLineId, result]),
  );

  const targetSubtotal = asFourDecimals(pricing.breakdown.subtotal);

  if (targetSubtotal === null) {
    pricingMismatch(
      'Pricing subtotal cannot be represented at four decimal places',
    );
  }

  const allocations = allocateServiceAmounts(pricing, targets, targetSubtotal);

  let subtotal = 0n;

  const lines = targets.map(
    ({ id, charge }, index): QueryDeepPartialEntity<QuoteLineEntity> => {
      const source = sources.get(charge.rateId);

      if (!source || source.rate.rateType !== charge.rateType) {
        throw new BusinessException(
          'QUOTE_RATE_PROVENANCE_INVALID',
          'Missing charge tariff provenance',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const classification = taxByTarget.get(id)?.classification;

      if (!classification) {
        throw new BusinessException(
          'QUOTE_TAX_PROVENANCE_INVALID',
          'Missing charge tax classification',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const allocation = allocations[index];
      const allocatedAmount = quoteMoney(allocation.amount);

      subtotal += allocation.amount;

      const quantity = asFourDecimals(charge.quantity);

      return {
        id,
        quoteId,
        lineNo: index + 1,
        lineType: QuoteLineType.BASE,
        sourceType: QuoteLineSource.RATE,
        rateType: charge.rateType,
        priceRateId: charge.rateId,
        taxRateId: null,
        targetLineId: null,
        descriptionSnapshot:
          descriptions[charge.kind] ?? pricingMismatch('Unknown charge kind'),
        pricingUnit: charge.pricingUnit,

        quantity:
          quantity !== null && quantity < 10n ** 19n
            ? quoteMoney(quantity)
            : null,

        unitPrice: charge.appliedRate,
        lineTotal: allocatedAmount,

        calculationSnapshot: {
          schema_version: 1,
          kind: charge.kind,
          tax_classification: classification,

          quantity: charge.quantity,
          applied_rate: charge.appliedRate,
          exact_amount: charge.exactAmount,

          rounding: {
            method: 'PROPORTIONAL_LARGEST_REMAINDER',
            allocated_line_total: allocatedAmount,
            adjustment: allocation.adjustment,
          },

          as_of: pricing.asOf,

          tariff: {
            scope: source.scope,
            priority: source.priority,
            effective_from: source.rate.effectiveFrom.toISOString(),
            effective_to: source.rate.effectiveTo?.toISOString() ?? null,
            effective_micros: source.rate.effectiveMicros ?? null,
          },

          ...details,
          ...charge.context,
        },
      };
    },
  );

  if (subtotal !== targetSubtotal) {
    pricingMismatch('Allocated service lines do not match Pricing subtotal');
  }

  if (storage) {
    const amount = asFourDecimals(storage.charge.exactAmount);
    const classification = taxByTarget.get(storage.id)?.classification;
    if (amount === null || !classification)
      pricingMismatch('Missing storage amount or tax classification');
    subtotal += amount;
    lines.push({
      id: storage.id,
      quoteId,
      lineNo: lines.length + 1,
      lineType: QuoteLineType.BASE,
      sourceType: QuoteLineSource.CODE,
      rateType: null,
      priceRateId: null,
      taxRateId: null,
      targetLineId: null,
      descriptionSnapshot: 'Temporary storage',
      pricingUnit: 'PER_DAY',
      quantity: quoteMoney(BigInt(storage.terms.billing_days) * 10_000n),
      unitPrice: storage.terms.daily_rate.amount,
      lineTotal: quoteMoney(amount),
      calculationSnapshot: {
        schema_version: 1,
        kind: storage.charge.kind,
        tax_classification: classification,
        storage_terms: storage.terms,
      },
    });
  }

  // Pricing rounds each tax line independently.
  // Preserve those rounded values and sum them without aggregate re-rounding.
  let taxTotal = 0n;

  for (const result of tax.lines) {
    if (result.classification !== 'TAXABLE') {
      continue;
    }

    const amount = asFourDecimals(result.roundedTaxAmount);

    if (amount === null) {
      pricingMismatch(
        'Pricing returned a tax amount that cannot be represented at four decimal places',
      );
    }

    taxTotal += amount;

    lines.push({
      id: randomUUID(),
      quoteId,
      lineNo: lines.length + 1,
      lineType: QuoteLineType.TAX,
      sourceType: QuoteLineSource.TAX,
      rateType: null,
      priceRateId: null,
      taxRateId: result.taxRateId,
      targetLineId: result.targetLineId,
      descriptionSnapshot:
        result.taxCode === DEMO_SERVICE_TAX_CODE
          ? 'Service tax'
          : 'Tax ' + result.taxCode,
      pricingUnit: null,
      quantity: null,
      unitPrice: null,
      lineTotal: quoteMoney(amount),

      calculationSnapshot: {
        schema_version: 1,
        tax_code: result.taxCode,
        as_of: tax.asOf,
        applied_percentage: result.appliedPercentage,
        exact_taxable_base: result.exactTaxableBase,
        exact_tax_amount: result.exactTaxAmount,
        rounded_tax_amount: result.roundedTaxAmount,
        effective_period: result.effectivePeriod,
      },
    });
  }

  return {
    lines,
    subtotal: quoteMoney(subtotal),
    taxTotal: quoteMoney(taxTotal),
    serviceTotal: quoteMoney(subtotal + taxTotal),
  };
}
