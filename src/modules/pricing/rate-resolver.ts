import { isRateAmount, MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { RATE_REGISTRY, SUPPORTED_CURRENCY } from './rate-registry.js';
import type {
  PricingUnit,
  RateDefinition,
  RateScope,
  RateType,
} from './rate-registry.js';

export interface RateLookup {
  readonly rateType: RateType;
  readonly currencyCode: string;
  readonly componentId?: number | null;
  readonly serviceId?: number | null;
  readonly packageId?: number | null;
  /** Authoritative Catalog projection supplied by the caller. */
  readonly packageOwnership?: {
    readonly id: number;
    readonly serviceId: number;
  };
  readonly deliveryZoneId?: number | null;
  readonly asOf: Date;
}

export interface RateCandidate {
  readonly id: string;
  readonly rateType: string;
  readonly currencyCode: string;
  readonly componentId: number | null;
  readonly serviceId: number | null;
  readonly packageId: number | null;
  readonly deliveryZoneId: number | null;
  readonly amount: string;
  readonly pricingUnit: string;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
  /** PostgreSQL precision when available. Null marks a non-finite endpoint or an open end. */
  readonly effectiveMicros?: {
    readonly from: string | null;
    readonly to: string | null;
  };
}

type RateErrorCode =
  | 'RATE_TYPE_INVALID'
  | 'RATE_CURRENCY_INVALID'
  | 'RATE_SCOPE_INVALID'
  | 'RATE_COMPONENT_INVALID'
  | 'RATE_PACKAGE_OWNERSHIP_INVALID'
  | 'RATE_AS_OF_INVALID'
  | 'RATE_MISSING'
  | 'RATE_AMBIGUOUS'
  | 'RATE_WINNER_INVALID'
  | 'RATE_UNIT_INCOMPATIBLE'
  | 'RATE_AMOUNT_INVALID';

export class RateResolutionError extends Error {
  constructor(
    readonly code: RateErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RateResolutionError';
  }
}

export interface ResolvedRate {
  readonly rate: RateCandidate;
  readonly scope: RateScope;
  readonly priority: number;
}

function isId(value: number | null): boolean {
  return (
    value === null ||
    (Number.isInteger(value) && value >= 1 && value <= MAX_PRICING_REFERENCE_ID)
  );
}

function dateMillis(value: unknown): number {
  try {
    return Date.prototype.getTime.call(value);
  } catch {
    return NaN;
  }
}

function validateComponent(
  definition: RateDefinition,
  componentId: number | null,
): void {
  if (
    !isId(componentId) ||
    (definition.component === 'forbidden' && componentId !== null) ||
    (definition.component === 'required' && componentId === null)
  ) {
    throw new RateResolutionError(
      'RATE_COMPONENT_INVALID',
      'The component binding is incompatible with the rate type',
    );
  }
}

function isEffective(rate: RateCandidate, asOf: number): boolean {
  const exact = rate.effectiveMicros;
  if (exact) {
    const { from, to } = exact;
    if (
      typeof from !== 'string' ||
      !/^-?\d+$/.test(from) ||
      (rate.effectiveTo !== null &&
        (typeof to !== 'string' || !/^-?\d+$/.test(to))) ||
      (rate.effectiveTo === null && to !== null) ||
      (to !== null && BigInt(to) <= BigInt(from))
    ) {
      throw new RateResolutionError(
        'RATE_WINNER_INVALID',
        'An applicable rate has an invalid effective interval',
      );
    }
    const instant = BigInt(asOf) * 1000n;
    return BigInt(from) <= instant && (to === null || instant < BigInt(to));
  }
  const from = dateMillis(rate.effectiveFrom);
  const to =
    rate.effectiveTo === null ? Infinity : dateMillis(rate.effectiveTo);
  if (
    !Number.isFinite(from) ||
    (rate.effectiveTo !== null && !Number.isFinite(to)) ||
    to <= from
  ) {
    throw new RateResolutionError(
      'RATE_WINNER_INVALID',
      'An applicable rate has an invalid effective interval',
    );
  }
  return from <= asOf && asOf < to;
}

function validateWinner(
  rate: RateCandidate,
  definition: RateDefinition,
  scope: RateScope,
): void {
  if (
    (rate.packageId !== null && rate.serviceId !== null) ||
    !definition.scopes.includes(scope)
  ) {
    throw new RateResolutionError(
      'RATE_SCOPE_INVALID',
      'The winning rate has an incompatible commercial scope',
    );
  }
  if (typeof rate.id !== 'string' || !rate.id.trim()) {
    throw new RateResolutionError(
      'RATE_WINNER_INVALID',
      'The winning rate is missing its identity',
    );
  }
  if (
    !definition.units.some((unit: PricingUnit) => unit === rate.pricingUnit)
  ) {
    throw new RateResolutionError(
      'RATE_UNIT_INCOMPATIBLE',
      'The winning rate has an incompatible pricing unit',
    );
  }
  // Exact NUMERIC(19,4) input. Preserve the string, including explicit zero.
  if (!isRateAmount(rate.amount)) {
    throw new RateResolutionError(
      'RATE_AMOUNT_INVALID',
      'The winning amount must be a nonnegative NUMERIC(19,4) decimal string',
    );
  }
}

/** Resolve one tariff from normalized records. Unit never participates in matching. */
export function resolveRate(
  lookup: RateLookup,
  candidates: readonly RateCandidate[],
): ResolvedRate {
  const {
    rateType,
    currencyCode,
    componentId = null,
    serviceId = null,
    packageId = null,
    deliveryZoneId = null,
    packageOwnership,
  } = lookup;
  if (!Object.hasOwn(RATE_REGISTRY, rateType)) {
    throw new RateResolutionError('RATE_TYPE_INVALID', 'Unknown rate type');
  }
  const definition: RateDefinition = RATE_REGISTRY[rateType];
  if (currencyCode !== SUPPORTED_CURRENCY) {
    throw new RateResolutionError(
      'RATE_CURRENCY_INVALID',
      'SYP is the only supported currency',
    );
  }
  if (![serviceId, packageId, deliveryZoneId].every(isId)) {
    throw new RateResolutionError(
      'RATE_SCOPE_INVALID',
      'Scope IDs must be PostgreSQL integers from 1 to 2147483647 or null',
    );
  }
  if (
    packageId !== null &&
    (serviceId === null ||
      packageOwnership?.id !== packageId ||
      packageOwnership.serviceId !== serviceId)
  ) {
    throw new RateResolutionError(
      'RATE_PACKAGE_OWNERSHIP_INVALID',
      'The requested package must belong to the requested service',
    );
  }
  if (
    packageId === null &&
    !definition.scopes.some((scope) => scope !== 'PACKAGE')
  ) {
    throw new RateResolutionError(
      'RATE_SCOPE_INVALID',
      'This rate type requires a package',
    );
  }
  validateComponent(definition, componentId);

  const asOf = dateMillis(lookup.asOf);
  if (!Number.isFinite(asOf)) {
    throw new RateResolutionError(
      'RATE_AS_OF_INVALID',
      'The lookup requires a valid as-of instant',
    );
  }

  const matching = candidates.filter(
    (rate) =>
      rate.rateType === rateType &&
      rate.currencyCode === currencyCode &&
      rate.componentId === componentId,
  );

  // Match a malformed dual-scope row to either requested scope it claims.
  // If it wins, validation rejects it instead of hiding it with a fallback.
  const scopes = [
    {
      scope: 'PACKAGE',
      matches: (rate: RateCandidate) =>
        packageId !== null && rate.packageId === packageId,
    },
    {
      scope: 'SERVICE',
      matches: (rate: RateCandidate) =>
        serviceId !== null && rate.serviceId === serviceId,
    },
    {
      scope: 'GENERAL',
      matches: (rate: RateCandidate) =>
        rate.packageId === null && rate.serviceId === null,
    },
  ] as const;

  for (const [scopeIndex, { scope, matches }] of scopes.entries()) {
    for (const [zoneIndex, zone] of [deliveryZoneId, null].entries()) {
      if (zoneIndex === 0 && zone === null) continue;
      const active = matching.filter(
        (rate) =>
          matches(rate) &&
          rate.deliveryZoneId === zone &&
          isEffective(rate, asOf),
      );
      if (active.length > 1) {
        throw new RateResolutionError(
          'RATE_AMBIGUOUS',
          'Multiple effective rates match the winning priority',
        );
      }
      const rate = active[0];
      if (rate) {
        validateWinner(rate, definition, scope);
        return { rate, scope, priority: scopeIndex * 2 + zoneIndex + 1 };
      }
    }
  }

  throw new RateResolutionError('RATE_MISSING', 'No effective rate matches');
}
