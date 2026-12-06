import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type {
  PricingCalculationResult,
  TaxCalculationResult,
} from '../pricing/pricing.service.js';
import type {
  Charge,
  TransportCharge,
} from '../pricing/box-rental-calculations.js';
import type { DemoStorageTarget } from './demo-storage-price.js';
import { QuoteLineType, QuoteLineSource } from './quote.enums.js';
import {
  asFourDecimals,
  quoteMoney,
  buildRateQuoteLines,
  type QuoteCharge,
  type LineTarget,
} from './furniture-quote-lines.js';

export type CustomerPricingResult = PricingCalculationResult;
type FullResult = Extract<
  CustomerPricingResult,
  { serviceSlug: 'full-moving' }
>;

type BoxResult = Extract<
  CustomerPricingResult,
  { serviceSlug: 'box-rental' | 'box-rental-moving' }
>;

function charge(
  kind: string,
  value: Charge<
    | TransportCharge['tariff']['rateType']
    | 'BOX_RENTAL_DAILY'
    | 'COMPANY_PACKING_PER_BOX'
  >,
  context?: QuoteCharge['context'],
): QuoteCharge {
  return {
    kind,
    ...value.tariff,
    quantity: value.quantity,
    exactAmount: value.exactAmount,
    ...(context ? { context } : {}),
  };
}
function transportation(kind: string, value: TransportCharge) {
  return charge(kind, value, {
    distance_meters: value.distance.meters,
    distance_km: value.distance.kilometers,
  });
}
export function customerQuoteTargets(
  pricing: CustomerPricingResult,
): LineTarget[] {
  if (
    pricing.serviceSlug === 'furniture-moving' ||
    pricing.serviceSlug === 'full-moving'
  )
    return pricing.breakdown.charges.map((item) => ({
      id: randomUUID(),
      charge: item,
    }));
  const b = pricing.breakdown;
  const charges: QuoteCharge[] = [
    charge('BOX_RENTAL', b.rental, {
      billable_days: b.timing.billableDays,
      box_quantity: b.boxQuantity,
    }),
    transportation('BOX_DELIVERY', b.delivery),
  ];
  if (pricing.serviceSlug === 'box-rental-moving') {
    charges.push(transportation('BOX_MOVING', pricing.breakdown.moving));
    if (pricing.breakdown.packing.charge)
      charges.push(charge('BOX_PACKING', pricing.breakdown.packing.charge));
  }
  charges.push(transportation('BOX_RETURN', b.return));
  return charges.map((item) => ({ id: randomUUID(), charge: item }));
}

function invalid(): never {
  throw new BusinessException(
    'QUOTE_PRICING_MISMATCH',
    'Invalid refundable deposit or settlement tariff.',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}

export function buildCustomerQuoteLines(
  quoteId: string,
  pricing: CustomerPricingResult,
  targets: readonly LineTarget[],
  tax: TaxCalculationResult,
  storage?: DemoStorageTarget,
) {
  if (pricing.serviceSlug === 'furniture-moving') {
    const b = pricing.breakdown;
    const result = buildRateQuoteLines(
      quoteId,
      pricing,
      targets,
      tax,
      {
        distance: b.distance,
        trip_count: b.tripCount,
        origin: b.origin,
        destination: b.destination,
      },
      storage,
    );
    return {
      ...result,
      depositTotal: '0.0000',
      grandTotal: result.serviceTotal,
    };
  }
  if (pricing.serviceSlug === 'full-moving') {
    const b = pricing.breakdown;
    const result = buildRateQuoteLines(
      quoteId,
      pricing,
      targets,
      tax,
      {
        package: b.package,
        box_days: b.boxDays,
        trips: b.trips,
        components: b.components,
        origin: b.origin,
        destination: b.destination,
        distance: b.distance,
      },
      storage,
    );
    const deposit = b.requiredRefundableDeposit;
    if (!deposit) {
      if (b.settlementTariffs !== null) invalid();
      return {
        ...result,
        depositTotal: '0.0000',
        grandTotal: result.serviceTotal,
      };
    }
    if (!b.settlementTariffs) invalid();
    return appendDeposit(
      quoteId,
      pricing,
      result,
      { ...deposit, tariff: deposit },
      b.settlementTariffs,
    );
  }
  return buildBoxQuoteLines(quoteId, pricing, targets, tax, storage);
}

function buildBoxQuoteLines(
  quoteId: string,
  pricing: BoxResult,
  targets: readonly LineTarget[],
  tax: TaxCalculationResult,
  storage?: DemoStorageTarget,
) {
  const b = pricing.breakdown;
  const result = buildRateQuoteLines(
    quoteId,
    pricing,
    targets,
    tax,
    {
      box_quantity: b.boxQuantity,
      planned_rental_days: b.timing.billableDays,
      ...(pricing.serviceSlug === 'box-rental-moving'
        ? {
            trips_per_stage: pricing.breakdown.tripsPerStage,
            safe_vehicle_capacity: pricing.breakdown.safeVehicleCapacity,
          }
        : {}),
    },
    storage,
  );
  return appendDeposit(
    quoteId,
    pricing,
    result,
    b.requiredRefundableDeposit,
    b.settlementTariffs,
  );
}

function appendDeposit(
  quoteId: string,
  pricing: BoxResult | FullResult,
  result: ReturnType<typeof buildRateQuoteLines>,
  deposit: Omit<
    BoxResult['breakdown']['requiredRefundableDeposit'],
    'tariff'
  > & {
    tariff: Pick<
      NonNullable<FullResult['breakdown']['requiredRefundableDeposit']>,
      'rateId' | 'rateType' | 'appliedRate' | 'pricingUnit'
    >;
  },
  settlementTariffs:
    | BoxResult['breakdown']['settlementTariffs']
    | NonNullable<FullResult['breakdown']['settlementTariffs']>,
) {
  const source = pricing.rateSources.find(
    (r) =>
      r.rate.id === deposit.tariff.rateId && r.rate.rateType === 'BOX_DEPOSIT',
  );
  if (!source) invalid();
  const amount = asFourDecimals(deposit.amount);
  const quantity = asFourDecimals(deposit.quantity);
  const serviceTotal = asFourDecimals(result.serviceTotal);
  if (amount === null || quantity === null || serviceTotal === null) invalid();
  for (const tariff of Object.values(settlementTariffs)) {
    if (
      !pricing.rateSources.some(
        ({ rate }) =>
          rate.id === tariff.rateId &&
          rate.rateType === tariff.rateType &&
          rate.amount === tariff.appliedRate,
      )
    )
      invalid();
  }
  const depositTotal = quoteMoney(amount);
  result.lines.push({
    id: randomUUID(),
    quoteId,
    lineNo: result.lines.length + 1,
    lineType: QuoteLineType.DEPOSIT,
    sourceType: QuoteLineSource.RATE,
    rateType: deposit.tariff.rateType,
    priceRateId: deposit.tariff.rateId,
    taxRateId: null,
    targetLineId: null,
    descriptionSnapshot: 'Refundable box deposit',
    pricingUnit: deposit.tariff.pricingUnit,
    quantity: quoteMoney(quantity),
    unitPrice: deposit.tariff.appliedRate,
    lineTotal: depositTotal,
    calculationSnapshot: {
      schema_version: 1,
      kind: 'BOX_DEPOSIT',
      exact_amount: deposit.exactAmount,
      as_of: pricing.asOf,
      settlement_tariffs: settlementTariffs,
      tariff: {
        scope: source.scope,
        priority: source.priority,
        effective_from: source.rate.effectiveFrom.toISOString(),
        effective_to: source.rate.effectiveTo?.toISOString() ?? null,
      },
    },
  });
  return {
    ...result,
    depositTotal,
    grandTotal: quoteMoney(serviceTotal + amount),
  };
}
