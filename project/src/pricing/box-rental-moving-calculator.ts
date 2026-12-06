import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import {
  BoxRentalCalculationError,
  boxRentalRateTypes,
  calculateBoxCharge,
  calculateBoxTotals,
  calculateTransport,
  getRouteMeters,
  getTariff,
  getTiming,
  validateBoxQuantity,
} from './box-rental-calculations.js';
import type {
  BoxTariffType,
  Charge,
  ConfirmedRoute,
  RentalTiming,
  TariffFact,
  TransportCharge,
} from './box-rental-calculations.js';
import { MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { SUPPORTED_CURRENCY } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

export interface BoxRentalMovingInput {
  /** Authoritative Catalog service projection. */
  readonly service: {
    readonly id: number;
    readonly slug: typeof ServiceSlug.BOX_RENTAL_MOVING;
  };
  readonly boxQuantity: number;
  readonly timing: RentalTiming;
  /** One Operations-approved safe capacity for all stages, supplied by a trusted caller. */
  readonly safeVehicleCapacity: number;
  /** Trusted binary packing choice normalized from Orders. */
  readonly packingByCompany: boolean;
  readonly routes: {
    /** Warehouse to the old home. */
    readonly delivery: ConfirmedRoute;
    /** Old home to the new home. */
    readonly moving: ConfirmedRoute;
    /** New home to the warehouse. */
    readonly return: ConfirmedRoute;
  };
  readonly rates: Readonly<
    Partial<Record<BoxTariffType | 'COMPANY_PACKING_PER_BOX', ResolvedRate>>
  >;
}

export interface BoxRentalMovingResult {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  readonly service: BoxRentalMovingInput['service'];
  readonly boxQuantity: number;
  readonly timing: Readonly<ReturnType<typeof getTiming>>;
  readonly safeVehicleCapacity: number;
  readonly tripsPerStage: number;
  readonly totalStageTrips: number;
  readonly rental: Charge<'BOX_RENTAL_DAILY'>;
  readonly delivery: TransportCharge;
  readonly moving: TransportCharge;
  readonly return: TransportCharge;
  readonly packing:
    | { readonly byCompany: false; readonly charge: null }
    | {
        readonly byCompany: true;
        readonly charge: Charge<'COMPANY_PACKING_PER_BOX'>;
      };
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

export function prepareBoxRentalMoving(
  input: Omit<BoxRentalMovingInput, 'rates'>,
) {
  const {
    service,
    boxQuantity,
    safeVehicleCapacity,
    packingByCompany,
    routes,
  } = input;
  if (
    service?.slug !== ServiceSlug.BOX_RENTAL_MOVING ||
    !Number.isInteger(service.id) ||
    service.id < 1 ||
    service.id > MAX_PRICING_REFERENCE_ID
  ) {
    throw new BoxRentalCalculationError(
      'SERVICE_INVALID',
      'A valid Box Rental + Moving service is required',
    );
  }
  validateBoxQuantity(boxQuantity);
  if (!Number.isSafeInteger(safeVehicleCapacity) || safeVehicleCapacity < 1) {
    throw new BoxRentalCalculationError(
      'CAPACITY_INVALID',
      'Safe vehicle capacity must be a positive safe integer',
    );
  }
  if (typeof packingByCompany !== 'boolean') {
    throw new BoxRentalCalculationError(
      'PACKING_INVALID',
      'A binary packing choice is required',
    );
  }
  const quantity = BigInt(boxQuantity);
  const capacity = BigInt(safeVehicleCapacity);
  const trips = (quantity + capacity - 1n) / capacity;

  const timing = getTiming(input.timing);
  const deliveryMeters = getRouteMeters(routes?.delivery, 'Delivery');
  const movingMeters = getRouteMeters(routes?.moving, 'Moving');
  const returnMeters = getRouteMeters(routes?.return, 'Return');

  return {
    rateTypes: packingByCompany
      ? [...boxRentalRateTypes, 'COMPANY_PACKING_PER_BOX' as const]
      : boxRentalRateTypes,
    calculate(rates: BoxRentalMovingInput['rates']): BoxRentalMovingResult {
      const pricedInput = { ...input, rates };
      const daily = getTariff(pricedInput, 'BOX_RENTAL_DAILY', 'GENERAL');
      const distance = getTariff(pricedInput, 'TRANSPORT_DISTANCE', 'GENERAL');
      const minimum = getTariff(pricedInput, 'TRANSPORT_MINIMUM', 'GENERAL');
      const deposit = getTariff(pricedInput, 'BOX_DEPOSIT', 'GENERAL');
      const damage = getTariff(pricedInput, 'BOX_DAMAGE', 'GENERAL');
      const loss = getTariff(pricedInput, 'BOX_LOSS', 'GENERAL');
      const companyPacking = packingByCompany
        ? calculateBoxCharge(
            getTariff(pricedInput, 'COMPANY_PACKING_PER_BOX', 'SERVICE'),
            quantity,
          )
        : null;

      const amountScale =
        Math.max(deliveryMeters.scale, movingMeters.scale, returnMeters.scale) +
        3 +
        4;
      const delivery = calculateTransport(
        deliveryMeters,
        distance,
        minimum,
        amountScale,
        trips,
      );
      const moving = calculateTransport(
        movingMeters,
        distance,
        minimum,
        amountScale,
        trips,
      );
      const collection = calculateTransport(
        returnMeters,
        distance,
        minimum,
        amountScale,
        trips,
      );
      const rental = calculateBoxCharge(
        daily,
        quantity * BigInt(timing.billableDays),
      );
      const requiredDeposit = calculateBoxCharge(deposit, quantity);
      const { depositAmount, ...totals } = calculateBoxTotals(
        rental.digits,
        delivery.digits + moving.digits + collection.digits,
        requiredDeposit.digits,
        amountScale,
        companyPacking?.digits,
      );
      return {
        currencyCode: SUPPORTED_CURRENCY,
        service: { id: service.id, slug: service.slug },
        boxQuantity,
        timing,
        safeVehicleCapacity,
        tripsPerStage: Number(trips),
        totalStageTrips: Number(trips * 3n),
        rental: rental.charge,
        delivery: delivery.charge,
        moving: moving.charge,
        return: collection.charge,
        packing: companyPacking
          ? { byCompany: true, charge: companyPacking.charge }
          : { byCompany: false, charge: null },
        ...totals,
        requiredRefundableDeposit: {
          ...requiredDeposit.charge,
          amount: depositAmount,
        },
        settlementTariffs: { damage, loss },
      };
    },
  };
}

export function calculateBoxRentalMoving(
  input: BoxRentalMovingInput,
): BoxRentalMovingResult {
  return prepareBoxRentalMoving(input).calculate(input.rates);
}
