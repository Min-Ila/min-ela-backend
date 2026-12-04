import { randomUUID } from 'node:crypto';

import { HttpStatus } from '@nestjs/common';
import type { QueryDeepPartialEntity } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import type {
  PricingCalculationResult,
  TaxCalculationResult,
} from '../pricing/pricing.service.js';
import type { QuoteLineEntity } from './entities/quote-line.entity.js';
import { QuoteLineSource, QuoteLineType } from './quote.enums.js';

type FurnitureResult = Extract<
  PricingCalculationResult,
  { serviceSlug: typeof ServiceSlug.FURNITURE_MOVING }
>;
type Charge = FurnitureResult['breakdown']['charges'][number];

/** Exact decimals from Pricing, including amounts beyond the persisted scale. */
function decimal(value: string) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    throw new BusinessException(
      'QUOTE_AMOUNT_INVALID',
      'Pricing returned an invalid exact decimal',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const [whole, fraction = ''] = value.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}

function quoteMoney(digits: bigint): string {
  if (digits >= 10n ** 19n) {
    throw new BusinessException(
      'QUOTE_AMOUNT_OVERFLOW',
      'Quote total exceeds the persisted monetary range',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const amount = digits.toString().padStart(5, '0');
  return amount.slice(0, -4) + '.' + amount.slice(-4);
}

function asFourDecimals(value: string): bigint | null {
  const { digits, scale } = decimal(value);
  if (scale <= 4) return digits * 10n ** BigInt(4 - scale);
  const factor = 10n ** BigInt(scale - 4);
  return digits % factor === 0n ? digits / factor : null;
}

function allocationRequired(): never {
  throw new BusinessException(
    'QUOTE_ROUNDING_POLICY_REQUIRED',
    'Exact charges cannot be reconciled without an approved rounding allocation',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

function roundExactTaxSum(amounts: readonly string[]): bigint {
  const values = amounts.map(decimal);
  const scale = values.reduce(
    (highest, value) => Math.max(highest, value.scale),
    2,
  );
  const units = values.reduce(
    (total, value) => total + value.digits * 10n ** BigInt(scale - value.scale),
    0n,
  );
  const factor = 10n ** BigInt(scale - 2);
  return ((units + factor / 2n) / factor) * 100n;
}

const descriptions: Record<Charge['kind'], string> = {
  TRIP_BASE: 'Furniture Moving trip base',
  DISTANCE: 'Road distance',
  ORIGIN_FLOORS: 'Pickup floor charge',
  DESTINATION_FLOORS: 'Drop-off floor charge',
};

interface LineTarget {
  readonly id: string;
  readonly charge: Charge;
}

export function buildFurnitureQuoteLines(
  quoteId: string,
  pricing: FurnitureResult,
  targets: readonly LineTarget[],
  tax: TaxCalculationResult,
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
      const amount = asFourDecimals(charge.exactAmount);
      if (amount === null) allocationRequired();
      subtotal += amount;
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
        descriptionSnapshot: descriptions[charge.kind],
        pricingUnit: charge.pricingUnit,
        quantity:
          quantity !== null && quantity < 10n ** 19n
            ? quoteMoney(quantity)
            : null,
        unitPrice: charge.appliedRate,
        lineTotal: quoteMoney(amount),
        calculationSnapshot: {
          schema_version: 1,
          kind: charge.kind,
          tax_classification: classification,
          quantity: charge.quantity,
          applied_rate: charge.appliedRate,
          exact_amount: charge.exactAmount,
          as_of: pricing.asOf,
          tariff: {
            scope: source.scope,
            priority: source.priority,
            effective_from: source.rate.effectiveFrom.toISOString(),
            effective_to: source.rate.effectiveTo?.toISOString() ?? null,
            effective_micros: source.rate.effectiveMicros ?? null,
          },
          distance: pricing.breakdown.distance,
          trip_count: pricing.breakdown.tripCount,
          origin: pricing.breakdown.origin,
          destination: pricing.breakdown.destination,
        },
      };
    },
  );

  // Preserve exact service lines. If their sum differs from the development
  // subtotal, the missing allocation decision must be supplied before issuance.
  if (subtotal !== asFourDecimals(pricing.breakdown.subtotal))
    allocationRequired();

  let taxTotal = 0n;
  const exactTaxes = [];
  for (const result of tax.lines) {
    if (result.classification !== 'TAXABLE') continue;
    const amount = asFourDecimals(result.roundedTaxAmount);
    if (amount === null) allocationRequired();
    taxTotal += amount;
    exactTaxes.push(result.exactTaxAmount);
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
      descriptionSnapshot: 'Tax ' + result.taxCode,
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
  if (taxTotal !== roundExactTaxSum(exactTaxes)) allocationRequired();
  return {
    lines,
    subtotal: quoteMoney(subtotal),
    taxTotal: quoteMoney(taxTotal),
    serviceTotal: quoteMoney(subtotal + taxTotal),
  };
}
