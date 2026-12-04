import type { RouteResult } from '../../geography/services/routing.service.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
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

type TariffType =
  | 'BOX_RENTAL_DAILY'
  | 'TRANSPORT_DISTANCE'
  | 'TRANSPORT_MINIMUM'
  | 'BOX_DEPOSIT'
  | 'BOX_DAMAGE'
  | 'BOX_LOSS';

type ConfirmedRoute = Readonly<Pick<RouteResult, 'distanceMeters'>>;

export interface BoxRentalInput {
  /** Authoritative Catalog service projection. */
  readonly service: {
    readonly id: number;
    readonly slug: typeof ServiceSlug.BOX_RENTAL;
  };
  readonly boxQuantity: number;
  readonly timing: {
    readonly agreedReturnWindowEnd: Date;
  } & (
    | { readonly mode: 'ESTIMATE'; readonly plannedDeliveryStart: Date }
    | { readonly mode: 'FINAL'; readonly actualDeliveryStart: Date }
  );
  readonly routes: {
    /** Confirmed Geography route from warehouse to the delivery address. */
    readonly delivery: ConfirmedRoute;
    /** Confirmed Geography route from the return address to the warehouse. */
    readonly return: ConfirmedRoute;
  };
  readonly rates: Readonly<Partial<Record<TariffType, ResolvedRate>>>;
}

interface TariffFact<T extends TariffType> {
  readonly rateType: T;
  readonly rateId: string;
  readonly pricingUnit: PricingUnit;
  readonly appliedRate: string;
  readonly scope: 'GENERAL';
  readonly priority: number;
}

interface Charge<T extends TariffType> {
  readonly tariff: TariffFact<T>;
  readonly quantity: string;
  readonly exactAmount: string;
}

interface TransportCharge extends Charge<
  'TRANSPORT_DISTANCE' | 'TRANSPORT_MINIMUM'
> {
  readonly distance: { readonly meters: string; readonly kilometers: string };
  readonly distanceCharge: Charge<'TRANSPORT_DISTANCE'>;
  readonly minimumCharge: Charge<'TRANSPORT_MINIMUM'>;
}

export interface BoxRentalResult {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  readonly service: BoxRentalInput['service'];
  readonly boxQuantity: number;
  readonly timing: {
    readonly mode: BoxRentalInput['timing']['mode'];
    readonly deliveryStart: string;
    readonly agreedReturnWindowEnd: string;
    readonly elapsedMilliseconds: string;
    readonly billableDays: number;
  };
  readonly rental: Charge<'BOX_RENTAL_DAILY'>;
  readonly delivery: TransportCharge;
  readonly return: TransportCharge;
  readonly exactTransportationFee: string;
  readonly exactSubtotal: string;
  /** Pre-tax service subtotal rounded half-up after summing exact amounts. */
  readonly subtotal: string;
  readonly requiredRefundableDeposit: Charge<'BOX_DEPOSIT'> & {
    readonly amount: string;
  };
  readonly settlementTariffs: {
    readonly damage: TariffFact<'BOX_DAMAGE'>;
    readonly loss: TariffFact<'BOX_LOSS'>;
  };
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
  | 'AMOUNT_OVERFLOW';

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

function getTiming(
  timing: BoxRentalInput['timing'],
): BoxRentalResult['timing'] {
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

function getRouteMeters(route: ConfirmedRoute, stage: 'Delivery' | 'Return') {
  const meters = readRoadMeters(route?.distanceMeters);
  if (!meters) {
    throw new BoxRentalCalculationError(
      'DISTANCE_INVALID',
      stage + ' requires a confirmed nonnegative road distance',
    );
  }
  return meters;
}

function getTariff<T extends TariffType>(
  input: BoxRentalInput,
  type: T,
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
    rule.scope !== 'GENERAL' ||
    resolved.scope !== rule.scope ||
    !rule.services.includes(input.service.slug) ||
    rate.serviceId !== null ||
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
    scope: resolved.scope,
    priority: resolved.priority,
  };
}

function calculateTransport(
  meters: ReturnType<typeof getRouteMeters>,
  distanceTariff: TariffFact<'TRANSPORT_DISTANCE'>,
  minimumTariff: TariffFact<'TRANSPORT_MINIMUM'>,
  amountScale: number,
) {
  const kmScale = meters.scale + 3;
  const kilometers = formatDecimal(meters.digits, kmScale);
  const distanceDigits =
    meters.digits *
    fourDecimalDigits(distanceTariff.appliedRate) *
    10n ** BigInt(amountScale - 4 - kmScale);
  const minimumDigits =
    fourDecimalDigits(minimumTariff.appliedRate) *
    10n ** BigInt(amountScale - 4);
  const distanceCharge = {
    tariff: distanceTariff,
    quantity: kilometers,
    exactAmount: formatDecimal(distanceDigits, amountScale),
  };
  const minimumCharge = {
    tariff: minimumTariff,
    quantity: '1',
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

export function calculateBoxRental(input: BoxRentalInput): BoxRentalResult {
  const { service, boxQuantity, routes } = input;
  if (
    service?.slug !== ServiceSlug.BOX_RENTAL ||
    !Number.isInteger(service.id) ||
    service.id < 1 ||
    service.id > MAX_PRICING_REFERENCE_ID
  ) {
    throw new BoxRentalCalculationError(
      'SERVICE_INVALID',
      'A valid Box Rental service is required',
    );
  }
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

  const timing = getTiming(input.timing);
  const deliveryMeters = getRouteMeters(routes?.delivery, 'Delivery');
  const returnMeters = getRouteMeters(routes?.return, 'Return');
  const daily = getTariff(input, 'BOX_RENTAL_DAILY');
  const distance = getTariff(input, 'TRANSPORT_DISTANCE');
  const minimum = getTariff(input, 'TRANSPORT_MINIMUM');
  const deposit = getTariff(input, 'BOX_DEPOSIT');
  const damage = getTariff(input, 'BOX_DAMAGE');
  const loss = getTariff(input, 'BOX_LOSS');

  // Use one integer scale for the two exact route amounts and the rental subtotal.
  const amountScale =
    Math.max(deliveryMeters.scale, returnMeters.scale) + 3 + 4;
  const delivery = calculateTransport(
    deliveryMeters,
    distance,
    minimum,
    amountScale,
  );
  const collection = calculateTransport(
    returnMeters,
    distance,
    minimum,
    amountScale,
  );
  const boxDays = BigInt(boxQuantity) * BigInt(timing.billableDays);
  const rentalDigits = boxDays * fourDecimalDigits(daily.appliedRate);
  const transportationDigits = delivery.digits + collection.digits;
  const subtotalDigits =
    rentalDigits * 10n ** BigInt(amountScale - 4) + transportationDigits;
  const depositDigits =
    BigInt(boxQuantity) * fourDecimalDigits(deposit.appliedRate);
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
    currencyCode: SUPPORTED_CURRENCY,
    service: { id: service.id, slug: service.slug },
    boxQuantity,
    timing,
    rental: {
      tariff: daily,
      quantity: boxDays.toString(),
      exactAmount: formatDecimal(rentalDigits, 4),
    },
    delivery: delivery.charge,
    return: collection.charge,
    exactTransportationFee: formatDecimal(transportationDigits, amountScale),
    exactSubtotal: formatDecimal(subtotalDigits, amountScale),
    subtotal,
    requiredRefundableDeposit: {
      tariff: deposit,
      quantity: String(boxQuantity),
      exactAmount: formatDecimal(depositDigits, 4),
      amount: depositAmount,
    },
    settlementTariffs: { damage, loss },
  };
}
