import type { RouteResult } from '../../geography/services/routing.service.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import {
  formatDecimal,
  fourDecimalDigits,
  readRoadMeters,
  roundMoney,
} from './calculation-decimals.js';
import { floorTariffs, readFloorFacts } from './calculation-floors.js';
import type { FloorFacts, FloorInput } from './calculation-floors.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { isRateAmount, MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { RATE_REGISTRY, SUPPORTED_CURRENCY } from './rate-registry.js';
import type { PricingUnit } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

const tariffTypes = [
  'FURNITURE_TRIP_BASE',
  'TRANSPORT_DISTANCE',
  ...Object.values(floorTariffs),
] as const;

type TariffType = (typeof tariffTypes)[number];
type ChargeKind =
  'TRIP_BASE' | 'DISTANCE' | 'ORIGIN_FLOORS' | 'DESTINATION_FLOORS';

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
  const facts = readFloorFacts(input);
  if (facts === 'FLOOR_INVALID') {
    throw new FurnitureMovingCalculationError(
      facts,
      side + ' floor must be an integer from -10 to 200',
    );
  }
  if (facts === 'ELEVATOR_INVALID') {
    throw new FurnitureMovingCalculationError(
      facts,
      side + ' elevator type is invalid',
    );
  }
  return facts;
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

export function prepareFurnitureMoving(
  input: Omit<FurnitureMovingInput, 'rates'>,
) {
  const { service, trips, route } = input;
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
  const meters = readRoadMeters(route?.distanceMeters);
  if (!meters) {
    throw new FurnitureMovingCalculationError(
      'DISTANCE_INVALID',
      'A confirmed nonnegative road distance is required',
    );
  }
  const origin = getFloorFacts(input.origin, 'Origin');
  const destination = getFloorFacts(input.destination, 'Destination');
  return {
    rateTypes: [
      'FURNITURE_TRIP_BASE',
      'TRANSPORT_DISTANCE',
      ...[origin, destination]
        .filter(({ billableFloors }) => billableFloors > 0)
        .map(({ elevatorType }) => floorTariffs[elevatorType]),
    ] satisfies TariffType[],
    calculate(rates: FurnitureMovingInput['rates']): FurnitureMovingResult {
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

      addCharge(
        'TRIP_BASE',
        'FURNITURE_TRIP_BASE',
        tripsQuantity * quantityFactor,
      );
      addCharge(
        'DISTANCE',
        'TRANSPORT_DISTANCE',
        tripsQuantity * meters.digits,
      );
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

      const subtotal = roundMoney(subtotalDigits, amountScale);
      if (subtotal === undefined) {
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
        subtotal,
      };
    },
  };
}

export function calculateFurnitureMoving(
  input: FurnitureMovingInput,
): FurnitureMovingResult {
  return prepareFurnitureMoving(input).calculate(input.rates);
}
