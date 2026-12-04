export const SUPPORTED_CURRENCY = 'SYP';

export const PRICING_UNITS = [
  'FIXED',
  'PER_UNIT',
  'PER_DAY',
  'PER_PERIOD',
  'PER_UNIT_DAY',
  'PER_KM',
  'PER_TRIP',
  'PER_HOUR',
  'PER_SQUARE_METER',
] as const;

export type PricingUnit = (typeof PRICING_UNITS)[number];

const commercialScopes = ['GENERAL', 'SERVICE', 'PACKAGE'] as const;
export type RateScope = (typeof commercialScopes)[number];

export interface RateDefinition {
  readonly units: readonly PricingUnit[];
  readonly scopes: readonly RateScope[];
  readonly component: 'required' | 'optional' | 'forbidden';
}

function sharedTariff(unit: PricingUnit): RateDefinition {
  // The documents specify units and the general scope hierarchy, but do
  // not fix tariff-by-tariff scope restrictions or component associations.
  // Optional binds the lookup to the exact supplied ID (including null).
  return { units: [unit], scopes: commercialScopes, component: 'optional' };
}

function fullMovingTariff(unit: PricingUnit): RateDefinition {
  return { units: [unit], scopes: ['SERVICE'], component: 'forbidden' };
}

// Pricing Decisions §§2–5 and §9.3 describe these tariff concepts and units.
// Except for documented identifiers such as PACKAGE_BASE and BOX_DAMAGE,
// the identifiers here are developer-owned names for those concepts.
export const RATE_REGISTRY = {
  BOX_RENTAL_DAILY: sharedTariff('PER_UNIT_DAY'),
  TRANSPORT_DISTANCE: sharedTariff('PER_KM'),
  TRANSPORT_MINIMUM: sharedTariff('PER_TRIP'),
  BOX_DEPOSIT: sharedTariff('PER_UNIT'),
  BOX_DAMAGE: sharedTariff('PER_UNIT'),
  BOX_LOSS: sharedTariff('PER_UNIT'),
  COMPANY_PACKING_PER_BOX: sharedTariff('PER_UNIT'),
  FURNITURE_TRIP_BASE: sharedTariff('PER_TRIP'),
  FLOOR_NONE: sharedTariff('PER_UNIT'),
  FLOOR_PASSENGER: sharedTariff('PER_UNIT'),
  FLOOR_FREIGHT: sharedTariff('PER_UNIT'),
  FULL_MOVING_EXTRA_BOX_DAY: fullMovingTariff('PER_UNIT_DAY'),
  FULL_MOVING_EXTRA_TRIP: fullMovingTariff('PER_TRIP'),
  FULL_MOVING_PACKING: fullMovingTariff('PER_UNIT'),
  FULL_MOVING_DISASSEMBLY: fullMovingTariff('FIXED'),
  FULL_MOVING_ASSEMBLY: fullMovingTariff('FIXED'),
  FULL_MOVING_ARRANGEMENT: fullMovingTariff('FIXED'),
  PACKAGE_BASE: {
    units: ['FIXED'],
    scopes: ['PACKAGE'],
    component: 'forbidden',
  },
} as const satisfies Record<string, RateDefinition>;

export type RateType = keyof typeof RATE_REGISTRY;
