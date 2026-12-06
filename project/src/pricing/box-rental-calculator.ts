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

export { BoxRentalCalculationError } from './box-rental-calculations.js';

export interface BoxRentalInput {
  /** Authoritative Catalog service projection. */
  readonly service: {
    readonly id: number;
    readonly slug: typeof ServiceSlug.BOX_RENTAL;
  };
  readonly boxQuantity: number;
  readonly timing: RentalTiming;
  readonly routes: {
    /** Confirmed Geography route from warehouse to the delivery address. */
    readonly delivery: ConfirmedRoute;
    /** Confirmed Geography route from the return address to the warehouse. */
    readonly return: ConfirmedRoute;
  };
  readonly rates: Readonly<Partial<Record<BoxTariffType, ResolvedRate>>>;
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

export function prepareBoxRental(input: Omit<BoxRentalInput, 'rates'>) {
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
  validateBoxQuantity(boxQuantity);

  const timing = getTiming(input.timing);
  const deliveryMeters = getRouteMeters(routes?.delivery, 'Delivery');
  const returnMeters = getRouteMeters(routes?.return, 'Return');
  return {
    rateTypes: boxRentalRateTypes,
    calculate(rates: BoxRentalInput['rates']): BoxRentalResult {
      const pricedInput = { ...input, rates };
      const daily = getTariff(pricedInput, 'BOX_RENTAL_DAILY', 'GENERAL');
      const distance = getTariff(pricedInput, 'TRANSPORT_DISTANCE', 'GENERAL');
      const minimum = getTariff(pricedInput, 'TRANSPORT_MINIMUM', 'GENERAL');
      const deposit = getTariff(pricedInput, 'BOX_DEPOSIT', 'GENERAL');
      const damage = getTariff(pricedInput, 'BOX_DAMAGE', 'GENERAL');
      const loss = getTariff(pricedInput, 'BOX_LOSS', 'GENERAL');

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
      const rental = calculateBoxCharge(daily, boxDays);
      const requiredDeposit = calculateBoxCharge(deposit, BigInt(boxQuantity));
      const { depositAmount, ...totals } = calculateBoxTotals(
        rental.digits,
        delivery.digits + collection.digits,
        requiredDeposit.digits,
        amountScale,
      );

      return {
        currencyCode: SUPPORTED_CURRENCY,
        service: { id: service.id, slug: service.slug },
        boxQuantity,
        timing,
        rental: rental.charge,
        delivery: delivery.charge,
        return: collection.charge,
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

export function calculateBoxRental(input: BoxRentalInput): BoxRentalResult {
  return prepareBoxRental(input).calculate(input.rates);
}
