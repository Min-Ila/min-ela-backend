import { plainToInstance, Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  validateSync,
} from 'class-validator';

import {
  PRICING_UNITS,
  RATE_REGISTRY,
  SUPPORTED_CURRENCY,
} from './rate-registry.js';
import type {
  PricingUnit,
  RateDefinition,
  RateScope,
  RateType,
} from './rate-registry.js';
import { isRateAmount, MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';

const rateTypes = Object.keys(RATE_REGISTRY);
const omitUndefined = ValidateIf(
  (_object, value: unknown) => value !== undefined,
);
const queryInteger = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
);

export class PricingListQuery {
  @queryInteger
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page = 1;

  @queryInteger
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @omitUndefined
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/)
  activeAt?: string;
}

export class PriceRateListQuery extends PricingListQuery {
  @omitUndefined
  @IsIn(rateTypes)
  rateType?: RateType;

  @omitUndefined
  @queryInteger
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  serviceId?: number;

  @omitUndefined
  @queryInteger
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  packageId?: number;

  @omitUndefined
  @queryInteger
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  zoneId?: number;

  @omitUndefined
  @IsIn([SUPPORTED_CURRENCY])
  currencyCode?: typeof SUPPORTED_CURRENCY;
}

export class TaxRateListQuery extends PricingListQuery {
  @omitUndefined
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  code?: string;
}

const optionalReference = ValidateIf(
  (_object, value: unknown) => value !== null && value !== undefined,
);

class RateInputDto {
  @IsIn(rateTypes)
  rateType!: RateType;

  @optionalReference
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  componentId?: number | null;

  @optionalReference
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  serviceId?: number | null;

  @optionalReference
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  packageId?: number | null;

  @optionalReference
  @IsInt()
  @Min(1)
  @Max(MAX_PRICING_REFERENCE_ID)
  deliveryZoneId?: number | null;

  @IsString()
  amount!: string;

  @IsIn([SUPPORTED_CURRENCY])
  currencyCode!: typeof SUPPORTED_CURRENCY;

  @IsIn(PRICING_UNITS)
  pricingUnit!: PricingUnit;

  @IsString()
  @Matches(/\S/)
  reason!: string;
}

export class PricingAdminInputError extends Error {
  constructor(readonly fields: readonly string[]) {
    super(`Invalid pricing administration input: ${fields.join(', ')}`);
  }
}

export function parsePricingDto<T extends object>(
  dto: new () => T,
  input: unknown,
): T {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new PricingAdminInputError(['input']);
  }
  const value = plainToInstance(dto, input);
  const errors = validateSync(value, {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
  });
  if (errors.length)
    throw new PricingAdminInputError(errors.map(({ property }) => property));
  return value;
}

/** Validates structure only. It grants no permission to persist a rate. */
export function validateRateInputStructure(input: unknown) {
  const dto = parsePricingDto(RateInputDto, input);
  const {
    componentId = null,
    serviceId = null,
    packageId = null,
    deliveryZoneId = null,
  } = dto;
  if (serviceId !== null && packageId !== null) {
    throw new PricingAdminInputError(['serviceId', 'packageId']);
  }
  const scope: RateScope =
    packageId !== null ? 'PACKAGE' : serviceId !== null ? 'SERVICE' : 'GENERAL';
  const definition: RateDefinition = RATE_REGISTRY[dto.rateType];
  if (!definition.scopes.includes(scope))
    throw new PricingAdminInputError(['scope']);
  if (!definition.units.includes(dto.pricingUnit))
    throw new PricingAdminInputError(['pricingUnit']);
  if (
    (definition.component === 'forbidden' && componentId !== null) ||
    (definition.component === 'required' && componentId === null)
  ) {
    throw new PricingAdminInputError(['componentId']);
  }
  if (!isRateAmount(dto.amount)) throw new PricingAdminInputError(['amount']);
  return {
    rateType: dto.rateType,
    pricingUnit: dto.pricingUnit,
    currencyCode: dto.currencyCode,
    amount: dto.amount,
    componentId,
    serviceId,
    packageId,
    deliveryZoneId,
    reason: dto.reason.trim(),
  };
}
