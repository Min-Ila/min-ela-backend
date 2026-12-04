import { ElevatorType } from '../../geography/constants/address.enums.js';
import type { RouteResult } from '../../geography/services/routing.service.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { isRateAmount, MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { RATE_REGISTRY, SUPPORTED_CURRENCY } from './rate-registry.js';
import type { PricingUnit } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

const floorTariffs = {
  [ElevatorType.NONE]: 'FLOOR_NONE',
  [ElevatorType.PASSENGER]: 'FLOOR_PASSENGER',
  [ElevatorType.FREIGHT]: 'FLOOR_FREIGHT',
} as const;

const tariffTypes = [
  'FURNITURE_TRIP_BASE',
  'TRANSPORT_DISTANCE',
  ...Object.values(floorTariffs),
] as const;

type TariffType = (typeof tariffTypes)[number];
type ChargeKind =
  'TRIP_BASE' | 'DISTANCE' | 'ORIGIN_FLOORS' | 'DESTINATION_FLOORS';

interface FloorInput {
  readonly floorNo: number;
  readonly elevatorType: ElevatorType;
}

export interface FurnitureMovingInput {
  /** Authoritative Catalog service projection. */
  readonly service: {
    readonly id: number;
    readonly slug: typeof ServiceSlug.FURNITURE_MOVING;
  };
  /** CONSULTATION counts must come from an approved assessment or trusted workflow. */
  readonly trips:
    | { readonly flow: 'SINGLE_TRIP'; readonly count: 1 }
    | { readonly flow: 'CONSULTATION'; readonly approvedCount: number };
  /** A successful, trusted Geography road route for the move. */
  readonly route: Readonly<Pick<RouteResult, 'distanceMeters'>>;
  readonly origin: FloorInput;
  readonly destination: FloorInput;
  readonly rates: Readonly<Partial<Record<TariffType, ResolvedRate>>>;
}

interface FloorFacts extends FloorInput {
  readonly billableFloors: number;
}

interface FurnitureCharge {
  readonly kind: ChargeKind;
  readonly rateType: TariffType;
  readonly rateId: string;
  readonly pricingUnit: PricingUnit;
  /** Total quantity across all approved trips. */
  readonly quantity: string;
  readonly appliedRate: string;
  readonly exactAmount: string;
}

export interface FurnitureMovingResult {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  readonly service: FurnitureMovingInput['service'];
  readonly tripCount: number;
  readonly distance: { readonly meters: string; readonly kilometers: string };
  readonly origin: FloorFacts;
  readonly destination: FloorFacts;
  readonly charges: readonly FurnitureCharge[];
  readonly exactSubtotal: string;
  /** Pre-tax subtotal rounded half-up to two decimals after summing exact charges. */
  readonly subtotal: string;
}

type ErrorCode =
  | 'SERVICE_INVALID'
  | 'TRIP_COUNT_INVALID'
  | 'DISTANCE_INVALID'
  | 'FLOOR_INVALID'
  | 'ELEVATOR_INVALID'
  | 'RATE_MISSING'
  | 'RATE_INCOMPATIBLE'
  | 'RATE_AMOUNT_INVALID'
  | 'AMOUNT_OVERFLOW';

export class FurnitureMovingCalculationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FurnitureMovingCalculationError';
  }
}

function getTripCount(trips: FurnitureMovingInput['trips']): number {
  if (trips?.flow === 'SINGLE_TRIP' && trips.count === 1) return 1;
  if (
    trips?.flow === 'CONSULTATION' &&
    Number.isSafeInteger(trips.approvedCount) &&
    trips.approvedCount > 0
  ) {
    return trips.approvedCount;
  }
  throw new FurnitureMovingCalculationError(
    'TRIP_COUNT_INVALID',
    'An approved trip count is required',
  );
}

function getFloorFacts(
  input: FloorInput,
  side: 'Origin' | 'Destination',
): FloorFacts {
  if (
    !input ||
    !Number.isInteger(input.floorNo) ||
    input.floorNo < -10 ||
    input.floorNo > 200
  ) {
    throw new FurnitureMovingCalculationError(
      'FLOOR_INVALID',
      side + ' floor must be an integer from -10 to 200',
    );
  }
  if (
    typeof input.elevatorType !== 'string' ||
    !Object.hasOwn(floorTariffs, input.elevatorType)
  ) {
    throw new FurnitureMovingCalculationError(
      'ELEVATOR_INVALID',
      side + ' elevator type is invalid',
    );
  }
  return {
    floorNo: input.floorNo,
    elevatorType: input.elevatorType,
    billableFloors: Math.abs(input.floorNo),
  };
}

function getMeters(meters: number | undefined) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    throw new FurnitureMovingCalculationError(
      'DISTANCE_INVALID',
      'A confirmed nonnegative road distance is required',
    );
  }

  // Expand the decimal representation of the Geography measurement before doing money arithmetic.
  const [mantissa, exponent = '0'] = String(meters).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return {
    digits: digits * 10n ** BigInt(Math.max(0, -scale)),
    scale: Math.max(0, scale),
  };
}

function formatDecimal(digits: bigint, scale: number, fixed = false): string {
  if (scale === 0) return digits.toString();
  const padded = digits.toString().padStart(scale + 1, '0');
  const whole = padded.slice(0, -scale);
  const fraction = padded.slice(-scale);
  if (fixed) return whole + '.' + fraction;
  const significantFraction = fraction.replace(/0+$/, '');
  return significantFraction ? whole + '.' + significantFraction : whole;
}

function validateTariff(
  type: TariffType,
  resolved: ResolvedRate,
  service: FurnitureMovingInput['service'],
) {
  const definition = RATE_REGISTRY[type];
  const rule = getCommercialRateRule(type);
  const rate = resolved?.rate;
  const expectedServiceId = rule.scope === 'SERVICE' ? service.id : null;

  if (
    !rate ||
    typeof rate.id !== 'string' ||
    !rate.id.trim() ||
    rate.rateType !== type ||
    rate.pricingUnit !== definition.units[0] ||
    rate.currencyCode !== SUPPORTED_CURRENCY ||
    resolved.scope !== rule.scope ||
    !rule.services.includes(service.slug) ||
    rate.serviceId !== expectedServiceId ||
    rate.packageId !== null ||
    rate.componentId !== null ||
    rate.deliveryZoneId !== null
  ) {
    throw new FurnitureMovingCalculationError(
      'RATE_INCOMPATIBLE',
      'Incompatible resolved tariff: ' + type,
    );
  }
  if (!isRateAmount(rate.amount)) {
    throw new FurnitureMovingCalculationError(
      'RATE_AMOUNT_INVALID',
      'Invalid tariff amount: ' + type,
    );
  }
}

function fourDecimalDigits(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(4, '0'));
}

export function calculateFurnitureMoving(
  input: FurnitureMovingInput,
): FurnitureMovingResult {
  const { service, trips, route, rates } = input;
  if (
    service?.slug !== ServiceSlug.FURNITURE_MOVING ||
    !Number.isInteger(service.id) ||
    service.id < 1 ||
    service.id > MAX_PRICING_REFERENCE_ID
  ) {
    throw new FurnitureMovingCalculationError(
      'SERVICE_INVALID',
      'A valid Furniture Moving service is required',
    );
  }

  const tripCount = getTripCount(trips);
  const meters = getMeters(route?.distanceMeters);
  const origin = getFloorFacts(input.origin, 'Origin');
  const destination = getFloorFacts(input.destination, 'Destination');
  for (const type of tariffTypes) {
    const resolved = rates?.[type];
    if (resolved !== undefined) validateTariff(type, resolved, service);
  }

  const kilometersScale = meters.scale + 3;
  const quantityFactor = 10n ** BigInt(kilometersScale);
  const amountScale = kilometersScale + 4;
  const tripsQuantity = BigInt(tripCount);
  let subtotalDigits = 0n;
  const charges: FurnitureCharge[] = [];

  function addCharge(
    kind: ChargeKind,
    type: TariffType,
    quantityDigits: bigint,
  ) {
    const rate = rates?.[type]?.rate;
    if (!rate) {
      throw new FurnitureMovingCalculationError(
        'RATE_MISSING',
        'Missing required tariff: ' + type,
      );
    }
    const amountDigits = quantityDigits * fourDecimalDigits(rate.amount);
    subtotalDigits += amountDigits;
    charges.push({
      kind,
      rateType: type,
      rateId: rate.id,
      pricingUnit: RATE_REGISTRY[type].units[0],
      quantity: formatDecimal(quantityDigits, kilometersScale),
      appliedRate: rate.amount,
      exactAmount: formatDecimal(amountDigits, amountScale),
    });
  }

  addCharge('TRIP_BASE', 'FURNITURE_TRIP_BASE', tripsQuantity * quantityFactor);
  addCharge('DISTANCE', 'TRANSPORT_DISTANCE', tripsQuantity * meters.digits);
  if (origin.billableFloors > 0) {
    addCharge(
      'ORIGIN_FLOORS',
      floorTariffs[origin.elevatorType],
      tripsQuantity * BigInt(origin.billableFloors) * quantityFactor,
    );
  }
  if (destination.billableFloors > 0) {
    addCharge(
      'DESTINATION_FLOORS',
      floorTariffs[destination.elevatorType],
      tripsQuantity * BigInt(destination.billableFloors) * quantityFactor,
    );
  }

  const roundingFactor = 10n ** BigInt(amountScale - 2);
  const roundedCents = (subtotalDigits + roundingFactor / 2n) / roundingFactor;
  // Retain exact intermediate precision while keeping amounts within the 15 integer digits of NUMERIC(19,4).
  if (
    subtotalDigits >= 10n ** BigInt(15 + amountScale) ||
    roundedCents >= 10n ** 17n
  ) {
    throw new FurnitureMovingCalculationError(
      'AMOUNT_OVERFLOW',
      'Furniture Moving subtotal exceeds monetary range',
    );
  }

  return {
    currencyCode: SUPPORTED_CURRENCY,
    service: { id: service.id, slug: service.slug },
    tripCount,
    distance: {
      meters: formatDecimal(meters.digits, meters.scale),
      kilometers: formatDecimal(meters.digits, kilometersScale),
    },
    origin,
    destination,
    charges,
    exactSubtotal: formatDecimal(subtotalDigits, amountScale),
    subtotal: formatDecimal(roundedCents, 2, true),
  };
}
