import type { RouteResult } from '../../geography/services/routing.service.js';
import type { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import {
  formatDecimal,
  fourDecimalDigits,
  readRoadMeters,
  roundMoney,
} from './calculation-decimals.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { isRateAmount, MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { RATE_REGISTRY, SUPPORTED_CURRENCY } from './rate-registry.js';
import type { PricingUnit } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

export type BoxTariffType =
  | 'BOX_RENTAL_DAILY'
  | 'TRANSPORT_DISTANCE'
  | 'TRANSPORT_MINIMUM'
  | 'BOX_DEPOSIT'
  | 'BOX_DAMAGE'
  | 'BOX_LOSS';

export const boxRentalRateTypes = [
  'BOX_RENTAL_DAILY',
  'TRANSPORT_DISTANCE',
  'TRANSPORT_MINIMUM',
  'BOX_DEPOSIT',
  'BOX_DAMAGE',
  'BOX_LOSS',
] as const satisfies readonly BoxTariffType[];

export type ConfirmedRoute = Readonly<Pick<RouteResult, 'distanceMeters'>>;

type PackingTariff = 'COMPANY_PACKING_PER_BOX';
type TariffScope<T> = T extends PackingTariff ? 'SERVICE' : 'GENERAL';

interface BoxTariffInput {
  readonly service: {
    readonly id: number;
    readonly slug:
      typeof ServiceSlug.BOX_RENTAL | typeof ServiceSlug.BOX_RENTAL_MOVING;
  };
  readonly rates: Readonly<
    Partial<Record<BoxTariffType | PackingTariff, ResolvedRate>>
  >;
}

export type RentalTiming = {
  readonly agreedReturnWindowEnd: Date;
} & (
  | { readonly mode: 'ESTIMATE'; readonly plannedDeliveryStart: Date }
  | { readonly mode: 'FINAL'; readonly actualDeliveryStart: Date }
);

export function validateBoxQuantity(boxQuantity: number): void {
  // Orders stores quantity as a positive PostgreSQL integer.
  if (
    !Number.isInteger(boxQuantity) ||
    boxQuantity < 1 ||
    boxQuantity > MAX_PRICING_REFERENCE_ID
  ) {
    throw new BoxRentalCalculationError(
      'BOX_QUANTITY_INVALID',
      'Box quantity must be a positive PostgreSQL integer',
    );
  }
}

export function calculateBoxCharge<T extends BoxTariffType | PackingTariff>(
  tariff: TariffFact<T>,
  quantity: bigint,
) {
  const digits = quantity * fourDecimalDigits(tariff.appliedRate);
  const charge: Charge<T> = {
    tariff,
    quantity: quantity.toString(),
    exactAmount: formatDecimal(digits, 4),
  };
  return { charge, digits };
}

export function calculateBoxTotals(
  rentalDigits: bigint,
  transportationDigits: bigint,
  depositDigits: bigint,
  amountScale: number,
  packingDigits = 0n,
) {
  const subtotalDigits =
    (rentalDigits + packingDigits) * 10n ** BigInt(amountScale - 4) +
    transportationDigits;
  const subtotal = roundMoney(subtotalDigits, amountScale);
  const depositAmount = roundMoney(depositDigits, 4);
  if (subtotal === undefined || depositAmount === undefined) {
    throw new BoxRentalCalculationError(
      'AMOUNT_OVERFLOW',
      subtotal === undefined
        ? 'Box Rental service subtotal exceeds monetary range'
        : 'Box Rental required deposit exceeds monetary range',
    );
  }
  return {
    exactTransportationFee: formatDecimal(transportationDigits, amountScale),
    exactSubtotal: formatDecimal(subtotalDigits, amountScale),
    subtotal,
    depositAmount,
  };
}

export interface TariffFact<T extends BoxTariffType | PackingTariff> {
  readonly rateType: T;
  readonly rateId: string;
  readonly pricingUnit: PricingUnit;
  readonly appliedRate: string;
  readonly scope: TariffScope<T>;
  readonly priority: number;
}

export interface Charge<T extends BoxTariffType | PackingTariff> {
  readonly tariff: TariffFact<T>;
  readonly quantity: string;
  readonly exactAmount: string;
}

export interface TransportCharge extends Charge<
  'TRANSPORT_DISTANCE' | 'TRANSPORT_MINIMUM'
> {
  readonly distance: { readonly meters: string; readonly kilometers: string };
  readonly distanceCharge: Charge<'TRANSPORT_DISTANCE'>;
  readonly minimumCharge: Charge<'TRANSPORT_MINIMUM'>;
}

type ErrorCode =
  | 'SERVICE_INVALID'
  | 'BOX_QUANTITY_INVALID'
  | 'TIMING_INVALID'
  | 'DURATION_INVALID'
  | 'DISTANCE_INVALID'
  | 'RATE_MISSING'
  | 'RATE_INCOMPATIBLE'
  | 'RATE_AMOUNT_INVALID'
  | 'AMOUNT_OVERFLOW'
  | 'CAPACITY_INVALID'
  | 'PACKING_INVALID';

export class BoxRentalCalculationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BoxRentalCalculationError';
  }
}

const DAY_MILLISECONDS = 86_400_000n;

export function getTiming(timing: RentalTiming) {
  const mode = timing?.mode;
  const start =
    mode === 'ESTIMATE'
      ? timing.plannedDeliveryStart
      : mode === 'FINAL'
        ? timing.actualDeliveryStart
        : undefined;
  const end = timing?.agreedReturnWindowEnd;

  if (
    !mode ||
    !(start instanceof Date) ||
    !(end instanceof Date) ||
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime())
  ) {
    throw new BoxRentalCalculationError(
      'TIMING_INVALID',
      'Delivery start and agreed return window end must be valid dates for the calculation mode',
    );
  }

  const elapsed = BigInt(end.getTime()) - BigInt(start.getTime());
  if (elapsed <= 0n) {
    throw new BoxRentalCalculationError(
      'DURATION_INVALID',
      'Agreed return window end must follow delivery start',
    );
  }
  return {
    mode,
    deliveryStart: start.toISOString(),
    agreedReturnWindowEnd: end.toISOString(),
    elapsedMilliseconds: elapsed.toString(),
    billableDays: Number((elapsed + DAY_MILLISECONDS - 1n) / DAY_MILLISECONDS),
  };
}

export function getRouteMeters(
  route: ConfirmedRoute,
  stage: 'Delivery' | 'Moving' | 'Return',
) {
  const meters = readRoadMeters(route?.distanceMeters);
  if (!meters) {
    throw new BoxRentalCalculationError(
      'DISTANCE_INVALID',
      stage + ' requires a confirmed nonnegative road distance',
    );
  }
  return meters;
}

export function getTariff<T extends BoxTariffType | PackingTariff>(
  input: BoxTariffInput,
  type: T,
  scope: TariffScope<T>,
): TariffFact<T> {
  const resolved = input.rates?.[type];
  if (resolved === undefined) {
    throw new BoxRentalCalculationError(
      'RATE_MISSING',
      'Missing required tariff: ' + type,
    );
  }

  const rate = resolved?.rate;
  const rule = getCommercialRateRule(type);
  const pricingUnit = RATE_REGISTRY[type].units[0];
  if (
    !rate ||
    typeof rate.id !== 'string' ||
    !rate.id.trim() ||
    rate.rateType !== type ||
    rate.pricingUnit !== pricingUnit ||
    rate.currencyCode !== SUPPORTED_CURRENCY ||
    rule.scope !== scope ||
    resolved.scope !== rule.scope ||
    !rule.services.includes(input.service.slug) ||
    rate.serviceId !== (scope === 'SERVICE' ? input.service.id : null) ||
    rate.packageId !== null ||
    rate.componentId !== null ||
    rate.deliveryZoneId !== null
  ) {
    throw new BoxRentalCalculationError(
      'RATE_INCOMPATIBLE',
      'Incompatible resolved tariff: ' + type,
    );
  }
  if (!isRateAmount(rate.amount)) {
    throw new BoxRentalCalculationError(
      'RATE_AMOUNT_INVALID',
      'Invalid tariff amount: ' + type,
    );
  }
  return {
    rateType: type,
    rateId: rate.id,
    pricingUnit,
    appliedRate: rate.amount,
    scope,
    priority: resolved.priority,
  };
}

export function calculateTransport(
  meters: ReturnType<typeof getRouteMeters>,
  distanceTariff: TariffFact<'TRANSPORT_DISTANCE'>,
  minimumTariff: TariffFact<'TRANSPORT_MINIMUM'>,
  amountScale: number,
  trips: bigint = 1n,
) {
  const kmScale = meters.scale + 3;
  const kilometers = formatDecimal(meters.digits, kmScale);
  const distanceDigits =
    trips *
    meters.digits *
    fourDecimalDigits(distanceTariff.appliedRate) *
    10n ** BigInt(amountScale - 4 - kmScale);
  const minimumDigits =
    trips *
    fourDecimalDigits(minimumTariff.appliedRate) *
    10n ** BigInt(amountScale - 4);
  const distanceCharge = {
    tariff: distanceTariff,
    quantity: formatDecimal(meters.digits * trips, kmScale),
    exactAmount: formatDecimal(distanceDigits, amountScale),
  };
  const minimumCharge = {
    tariff: minimumTariff,
    quantity: trips.toString(),
    exactAmount: formatDecimal(minimumDigits, amountScale),
  };
  const useMinimum = minimumDigits > distanceDigits;
  const charge: TransportCharge = {
    ...(useMinimum ? minimumCharge : distanceCharge),
    distance: {
      meters: formatDecimal(meters.digits, meters.scale),
      kilometers,
    },
    distanceCharge,
    minimumCharge,
  };
  return { charge, digits: useMinimum ? minimumDigits : distanceDigits };
}
