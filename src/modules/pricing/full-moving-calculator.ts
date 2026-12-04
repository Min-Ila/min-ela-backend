import type { RouteResult } from '../../geography/services/routing.service.js';
import type {
  CatalogPackageReadModel,
  CatalogServiceReadModel,
} from '../catalog/catalog-reader.js';
import { ServiceComponentCode as Component } from '../catalog/constants/service-component-code.js';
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
import type { PricingUnit, RateScope } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

const componentCharges = {
  [Component.PACKING]: {
    flag: 'includesPacking',
    tariff: 'FULL_MOVING_PACKING',
  },
  [Component.DISASSEMBLY]: {
    flag: 'includesDisassembly',
    tariff: 'FULL_MOVING_DISASSEMBLY',
  },
  [Component.ASSEMBLY]: {
    flag: 'includesAssembly',
    tariff: 'FULL_MOVING_ASSEMBLY',
  },
  [Component.ARRANGEMENT]: {
    flag: 'includesArrangement',
    tariff: 'FULL_MOVING_ARRANGEMENT',
  },
} as const;

type OptionalComponent = keyof typeof componentCharges;
type Tariff =
  | (typeof componentCharges)[OptionalComponent]['tariff']
  | (typeof floorTariffs)[keyof typeof floorTariffs]
  | 'PACKAGE_BASE'
  | 'FULL_MOVING_EXTRA_BOX_DAY'
  | 'FULL_MOVING_EXTRA_TRIP'
  | 'TRANSPORT_DISTANCE'
  | 'BOX_DEPOSIT'
  | 'BOX_DAMAGE'
  | 'BOX_LOSS';
type FullMovingPackage = Readonly<
  Pick<
    CatalogPackageReadModel,
    | 'id'
    | 'serviceId'
    | 'code'
    | 'includedBoxes'
    | 'includedTrips'
    | 'includedRentalDays'
    | (typeof componentCharges)[OptionalComponent]['flag']
  >
>;
type ChargeKind =
  | 'PACKAGE_BASE'
  | 'EXTRA_BOX_DAYS'
  | 'EXTRA_TRIPS'
  | 'DISTANCE'
  | 'ORIGIN_FLOORS'
  | 'DESTINATION_FLOORS'
  | OptionalComponent;

export interface FullMovingInput {
  readonly service: Readonly<Pick<CatalogServiceReadModel, 'id'>> & {
    readonly slug: typeof ServiceSlug.FULL_MOVING;
  };
  /** Selected eligible package from Catalog, after the owning workflow verifies eligibility. */
  readonly package: FullMovingPackage;
  readonly boxQuantity: number;
  readonly billableRentalDays: number;
  /** Count supplied by an authorized workflow after any required assessment. */
  readonly approvedTripCount: number;
  readonly route: Readonly<Pick<RouteResult, 'distanceMeters'>>;
  readonly origin: FloorInput;
  readonly destination: FloorInput;
  readonly selectedComponents: readonly OptionalComponent[];
  /** A trusted determination for the order's box rental. Required when boxes are used. */
  readonly depositApplicability?: 'REQUIRED' | 'NOT_APPLICABLE';
  readonly rates: Readonly<Partial<Record<Tariff, ResolvedRate>>>;
}

interface TariffFact<T extends Tariff> {
  readonly rateType: T;
  readonly rateId: string;
  readonly pricingUnit: PricingUnit;
  readonly scope: RateScope;
  readonly priority: number;
  readonly appliedRate: string;
}

interface FullMovingCharge extends TariffFact<Tariff> {
  readonly kind: ChargeKind;
  readonly quantity: string;
  readonly exactAmount: string;
}

export interface FullMovingResult {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  readonly service: FullMovingInput['service'];
  readonly package: FullMovingPackage;
  readonly boxDays: {
    readonly boxQuantity: number;
    readonly billableRentalDays: number;
    readonly total: string;
    readonly included: string;
    readonly extra: string;
  };
  readonly trips: {
    readonly approved: number;
    readonly included: number;
    readonly extra: number;
  };
  readonly components: readonly {
    readonly code: OptionalComponent;
    readonly included: boolean;
    readonly selected: boolean;
  }[];
  readonly distance: { readonly meters: string; readonly kilometers: string };
  readonly origin: FloorFacts;
  readonly destination: FloorFacts;
  readonly charges: readonly FullMovingCharge[];
  readonly exactSubtotal: string;
  readonly subtotal: string;
  readonly requiredRefundableDeposit:
    | (TariffFact<'BOX_DEPOSIT'> & {
        readonly quantity: string;
        readonly exactAmount: string;
        readonly amount: string;
      })
    | null;
  readonly settlementTariffs: {
    readonly damage: TariffFact<'BOX_DAMAGE'>;
    readonly loss: TariffFact<'BOX_LOSS'>;
  } | null;
}

type ErrorCode =
  | 'SERVICE_INVALID'
  | 'PACKAGE_INVALID'
  | 'PACKAGE_OWNERSHIP_INVALID'
  | 'QUANTITY_INVALID'
  | 'TRIP_COUNT_INVALID'
  | 'DISTANCE_INVALID'
  | 'FLOOR_INVALID'
  | 'ELEVATOR_INVALID'
  | 'COMPONENT_INVALID'
  | 'DEPOSIT_APPLICABILITY_INVALID'
  | 'RATE_MISSING'
  | 'RATE_INCOMPATIBLE'
  | 'RATE_AMOUNT_INVALID'
  | 'AMOUNT_OVERFLOW';

export class FullMovingCalculationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FullMovingCalculationError';
  }
}

function isQuantity(value: number, minimum = 0): boolean {
  return (
    Number.isInteger(value) &&
    value >= minimum &&
    value <= MAX_PRICING_REFERENCE_ID
  );
}

function isOptionalComponent(value: unknown): value is OptionalComponent {
  return typeof value === 'string' && Object.hasOwn(componentCharges, value);
}

function getFloor(
  input: FloorInput,
  side: 'Origin' | 'Destination',
): FloorFacts {
  const facts = readFloorFacts(input);
  if (typeof facts === 'string') {
    throw new FullMovingCalculationError(
      facts,
      side + ' floor or elevator is invalid',
    );
  }
  return facts;
}

function getTariff<T extends Tariff>(
  input: FullMovingInput,
  type: T,
): TariffFact<T> {
  const resolved = input.rates?.[type];
  if (resolved === undefined) {
    throw new FullMovingCalculationError(
      'RATE_MISSING',
      'Missing required tariff: ' + type,
    );
  }
  const rate = resolved?.rate;
  const { scope, services } = getCommercialRateRule(type);
  const unit = RATE_REGISTRY[type].units[0];
  if (
    !rate ||
    typeof rate.id !== 'string' ||
    !rate.id.trim() ||
    rate.rateType !== type ||
    rate.pricingUnit !== unit ||
    rate.currencyCode !== SUPPORTED_CURRENCY ||
    resolved.scope !== scope ||
    !services.includes(input.service.slug) ||
    rate.serviceId !== (scope === 'SERVICE' ? input.service.id : null) ||
    rate.packageId !== (scope === 'PACKAGE' ? input.package.id : null) ||
    rate.componentId !== null ||
    rate.deliveryZoneId !== null
  ) {
    throw new FullMovingCalculationError(
      'RATE_INCOMPATIBLE',
      'Incompatible resolved tariff: ' + type,
    );
  }
  if (!isRateAmount(rate.amount)) {
    throw new FullMovingCalculationError(
      'RATE_AMOUNT_INVALID',
      'Invalid tariff amount: ' + type,
    );
  }
  return {
    rateType: type,
    rateId: rate.id,
    pricingUnit: unit,
    scope,
    priority: resolved.priority,
    appliedRate: rate.amount,
  };
}

function requiresDeposit(input: Omit<FullMovingInput, 'rates'>): boolean {
  const { boxQuantity, depositApplicability } = input;
  if (
    depositApplicability === 'NOT_APPLICABLE' ||
    (boxQuantity === 0 && depositApplicability === undefined)
  ) {
    return false;
  }
  if (depositApplicability !== 'REQUIRED' || boxQuantity === 0) {
    throw new FullMovingCalculationError(
      'DEPOSIT_APPLICABILITY_INVALID',
      'A trusted deposit decision consistent with box usage is required',
    );
  }
  return true;
}

function getDeposit(input: FullMovingInput, required: boolean) {
  if (!required)
    return { requiredRefundableDeposit: null, settlementTariffs: null };
  const { boxQuantity } = input;
  const tariff = getTariff(input, 'BOX_DEPOSIT');
  const digits = BigInt(boxQuantity) * fourDecimalDigits(tariff.appliedRate);
  const amount = roundMoney(digits, 4);
  if (amount === undefined) {
    throw new FullMovingCalculationError(
      'AMOUNT_OVERFLOW',
      'Full Moving required deposit exceeds monetary range',
    );
  }
  return {
    requiredRefundableDeposit: {
      ...tariff,
      quantity: String(boxQuantity),
      exactAmount: formatDecimal(digits, 4),
      amount,
    },
    settlementTariffs: {
      damage: getTariff(input, 'BOX_DAMAGE'),
      loss: getTariff(input, 'BOX_LOSS'),
    },
  };
}

export function prepareFullMoving(input: Omit<FullMovingInput, 'rates'>) {
  const {
    service,
    package: pkg,
    boxQuantity,
    billableRentalDays,
    approvedTripCount,
    selectedComponents,
  } = input;
  if (service?.slug !== ServiceSlug.FULL_MOVING || !isQuantity(service.id, 1)) {
    throw new FullMovingCalculationError(
      'SERVICE_INVALID',
      'A valid Full Moving service is required',
    );
  }
  const componentCodes =
    Object.keys(componentCharges).filter(isOptionalComponent);
  if (
    !pkg ||
    !isQuantity(pkg.id, 1) ||
    typeof pkg.code !== 'string' ||
    !pkg.code.trim() ||
    ![pkg.includedBoxes, pkg.includedTrips, pkg.includedRentalDays].every(
      (value) => isQuantity(value),
    ) ||
    componentCodes.some(
      (code) => typeof pkg[componentCharges[code].flag] !== 'boolean',
    )
  ) {
    throw new FullMovingCalculationError(
      'PACKAGE_INVALID',
      'Package identity and allowances are invalid',
    );
  }
  if (pkg.serviceId !== service.id) {
    throw new FullMovingCalculationError(
      'PACKAGE_OWNERSHIP_INVALID',
      'Package must belong to the Full Moving service',
    );
  }
  if (
    !isQuantity(boxQuantity) ||
    !isQuantity(billableRentalDays, boxQuantity > 0 ? 1 : 0)
  ) {
    throw new FullMovingCalculationError(
      'QUANTITY_INVALID',
      'Box quantity and billable rental days are invalid',
    );
  }
  if (!isQuantity(approvedTripCount, 1)) {
    throw new FullMovingCalculationError(
      'TRIP_COUNT_INVALID',
      'An approved positive trip count is required',
    );
  }
  if (
    !Array.isArray(selectedComponents) ||
    Array.from(selectedComponents).some((value) => !isOptionalComponent(value))
  ) {
    throw new FullMovingCalculationError(
      'COMPONENT_INVALID',
      'An unsupported Full Moving component was selected',
    );
  }
  const meters = readRoadMeters(input.route?.distanceMeters);
  if (!meters) {
    throw new FullMovingCalculationError(
      'DISTANCE_INVALID',
      'A confirmed nonnegative road distance is required',
    );
  }
  const origin = getFloor(input.origin, 'Origin');
  const destination = getFloor(input.destination, 'Destination');
  const depositRequired = requiresDeposit(input);
  const components = componentCodes.map((code) => ({
    code,
    included: pkg[componentCharges[code].flag],
    selected: selectedComponents.includes(code),
  }));

  const totalBoxDays = BigInt(boxQuantity) * BigInt(billableRentalDays);
  const includedBoxDays =
    BigInt(Math.min(boxQuantity, pkg.includedBoxes)) *
    BigInt(Math.min(billableRentalDays, pkg.includedRentalDays));
  const extraBoxDays = totalBoxDays - includedBoxDays;
  const extraTrips = Math.max(0, approvedTripCount - pkg.includedTrips);
  const chargeableComponents = components.filter(
    ({ code, included, selected }) =>
      selected && !included && (code !== Component.PACKING || boxQuantity > 0),
  );
  const rateTypes: Tariff[] = ['PACKAGE_BASE', 'TRANSPORT_DISTANCE'];
  if (extraBoxDays > 0n) rateTypes.push('FULL_MOVING_EXTRA_BOX_DAY');
  if (extraTrips > 0) rateTypes.push('FULL_MOVING_EXTRA_TRIP');
  for (const floor of [origin, destination]) {
    if (floor.billableFloors > 0)
      rateTypes.push(floorTariffs[floor.elevatorType]);
  }
  for (const { code } of chargeableComponents)
    rateTypes.push(componentCharges[code].tariff);
  if (depositRequired) rateTypes.push('BOX_DEPOSIT', 'BOX_DAMAGE', 'BOX_LOSS');

  return {
    rateTypes: rateTypes,
    calculate(rates: FullMovingInput['rates']): FullMovingResult {
      const pricedInput = { ...input, rates };
      const deposit = getDeposit(pricedInput, depositRequired);
      const trips = BigInt(approvedTripCount);
      const kmScale = meters.scale + 3;
      const quantityScale = 10n ** BigInt(kmScale);
      const amountScale = kmScale + 4;
      const charges: FullMovingCharge[] = [];
      let subtotalDigits = 0n;

      function addCharge(kind: ChargeKind, type: Tariff, qty: bigint) {
        const tariff = getTariff(pricedInput, type);
        const amountDigits = qty * fourDecimalDigits(tariff.appliedRate);
        subtotalDigits += amountDigits;
        charges.push({
          kind,
          ...tariff,
          quantity: formatDecimal(qty, kmScale),
          exactAmount: formatDecimal(amountDigits, amountScale),
        });
      }

      addCharge('PACKAGE_BASE', 'PACKAGE_BASE', quantityScale);
      if (extraBoxDays > 0n)
        addCharge(
          'EXTRA_BOX_DAYS',
          'FULL_MOVING_EXTRA_BOX_DAY',
          extraBoxDays * quantityScale,
        );
      if (extraTrips > 0)
        addCharge(
          'EXTRA_TRIPS',
          'FULL_MOVING_EXTRA_TRIP',
          BigInt(extraTrips) * quantityScale,
        );
      addCharge('DISTANCE', 'TRANSPORT_DISTANCE', trips * meters.digits);
      if (origin.billableFloors > 0) {
        addCharge(
          'ORIGIN_FLOORS',
          floorTariffs[origin.elevatorType],
          trips * BigInt(origin.billableFloors) * quantityScale,
        );
      }
      if (destination.billableFloors > 0) {
        addCharge(
          'DESTINATION_FLOORS',
          floorTariffs[destination.elevatorType],
          trips * BigInt(destination.billableFloors) * quantityScale,
        );
      }
      for (const { code } of chargeableComponents) {
        const quantity = code === Component.PACKING ? BigInt(boxQuantity) : 1n;
        addCharge(
          code,
          componentCharges[code].tariff,
          quantity * quantityScale,
        );
      }

      const subtotal = roundMoney(subtotalDigits, amountScale);
      if (subtotal === undefined) {
        throw new FullMovingCalculationError(
          'AMOUNT_OVERFLOW',
          'Full Moving service subtotal exceeds monetary range',
        );
      }
      return {
        currencyCode: SUPPORTED_CURRENCY,
        service: { id: service.id, slug: service.slug },
        package: {
          id: pkg.id,
          serviceId: pkg.serviceId,
          code: pkg.code,
          includedBoxes: pkg.includedBoxes,
          includedTrips: pkg.includedTrips,
          includedRentalDays: pkg.includedRentalDays,
          includesPacking: pkg.includesPacking,
          includesDisassembly: pkg.includesDisassembly,
          includesAssembly: pkg.includesAssembly,
          includesArrangement: pkg.includesArrangement,
        },
        boxDays: {
          boxQuantity,
          billableRentalDays,
          total: totalBoxDays.toString(),
          included: includedBoxDays.toString(),
          extra: extraBoxDays.toString(),
        },
        trips: {
          approved: approvedTripCount,
          included: Math.min(approvedTripCount, pkg.includedTrips),
          extra: extraTrips,
        },
        components,
        distance: {
          meters: formatDecimal(meters.digits, meters.scale),
          kilometers: formatDecimal(meters.digits, kmScale),
        },
        origin,
        destination,
        charges,
        exactSubtotal: formatDecimal(subtotalDigits, amountScale),
        subtotal,
        ...deposit,
      };
    },
  };
}

export function calculateFullMoving(input: FullMovingInput): FullMovingResult {
  return prepareFullMoving(input).calculate(input.rates);
}
