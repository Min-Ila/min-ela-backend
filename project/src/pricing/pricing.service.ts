import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';

import { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { prepareBoxRental } from './box-rental-calculator.js';
import type {
  BoxRentalInput,
  BoxRentalResult,
} from './box-rental-calculator.js';
import { prepareBoxRentalMoving } from './box-rental-moving-calculator.js';
import type {
  BoxRentalMovingInput,
  BoxRentalMovingResult,
} from './box-rental-moving-calculator.js';
import { prepareFullMoving } from './full-moving-calculator.js';
import type {
  FullMovingInput,
  FullMovingResult,
} from './full-moving-calculator.js';
import { prepareFurnitureMoving } from './furniture-moving-calculator.js';
import type {
  FurnitureMovingInput,
  FurnitureMovingResult,
} from './furniture-moving-calculator.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { PricingRateReader } from './pricing-rate-reader.js';
import { PricingTaxRateReader } from './pricing-tax-rate-reader.js';
import { prepareTaxCalculation } from './tax-calculator.js';
import type {
  TaxCalculationInput,
  TaxCalculationResult,
} from './tax-calculator.js';
export type {
  TaxCalculationInput,
  TaxCalculationResult,
} from './tax-calculator.js';
import { MAX_PRICING_REFERENCE_ID } from './rate-input-rules.js';
import { SUPPORTED_CURRENCY } from './rate-registry.js';
import type { RateType } from './rate-registry.js';
import { RateResolutionError, resolveRate } from './rate-resolver.js';
import type { ResolvedRate } from './rate-resolver.js';

type ServiceInputs = {
  [ServiceSlug.FURNITURE_MOVING]: Omit<
    FurnitureMovingInput,
    'service' | 'rates'
  >;
  [ServiceSlug.BOX_RENTAL]: Omit<BoxRentalInput, 'service' | 'rates'>;
  [ServiceSlug.BOX_RENTAL_MOVING]: Omit<
    BoxRentalMovingInput,
    'service' | 'rates'
  >;
  [ServiceSlug.FULL_MOVING]: Omit<
    FullMovingInput,
    'service' | 'rates' | 'package'
  > & {
    /** Selected package whose eligibility and required assessment the caller has verified. */
    readonly packageId: number;
  };
};
type ServiceResults = {
  [ServiceSlug.FURNITURE_MOVING]: FurnitureMovingResult;
  [ServiceSlug.BOX_RENTAL]: BoxRentalResult;
  [ServiceSlug.BOX_RENTAL_MOVING]: BoxRentalMovingResult;
  [ServiceSlug.FULL_MOVING]: FullMovingResult;
};
type PricingServiceSlug = keyof ServiceInputs;

/** Internal trusted backend input. The consumer owns authorization and fact collection. */
export type PricingCalculationInput = {
  [Slug in PricingServiceSlug]: {
    readonly serviceSlug: Slug;
    readonly serviceId: number;
    readonly asOf: Date;
    readonly facts: ServiceInputs[Slug];
  };
}[PricingServiceSlug];

export type PricingCalculationResult = {
  [Slug in PricingServiceSlug]: {
    readonly serviceSlug: Slug;
    readonly asOf: string;
    readonly breakdown: ServiceResults[Slug];
    readonly rateSources: readonly ResolvedRate[];
  };
}[PricingServiceSlug];

type ContextError =
  'SERVICE_INVALID' | 'PACKAGE_INVALID' | 'PACKAGE_OWNERSHIP_INVALID';

export class PricingCalculationContextError extends Error {
  constructor(
    readonly code: ContextError,
    message: string,
  ) {
    super(message);
    this.name = 'PricingCalculationContextError';
  }
}

function isId(id: number): boolean {
  return Number.isInteger(id) && id > 0 && id <= MAX_PRICING_REFERENCE_ID;
}

@Injectable()
export class PricingService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly catalog: CatalogReader,
    private readonly rates: PricingRateReader,
    private readonly compatibility: PricingRateCompatibility,
    private readonly taxRates: PricingTaxRateReader,
  ) {}

  /**
   * Collect external facts before calling. A supplied manager is reused as-is.
   * For cross-statement snapshot consistency, use REPEATABLE READ or stronger
   * when the caller owns the transaction. Rate candidates always use one statement.
   */
  async calculate(
    input: PricingCalculationInput,
    manager?: EntityManager,
  ): Promise<PricingCalculationResult> {
    let milliseconds: number;
    try {
      milliseconds = Date.prototype.getTime.call(input.asOf);
    } catch {
      milliseconds = NaN;
    }
    if (!Number.isFinite(milliseconds)) {
      throw new RateResolutionError(
        'RATE_AS_OF_INVALID',
        'Pricing requires a valid server-selected calculation instant',
      );
    }
    const asOf = new Date(milliseconds);
    if (
      !isId(input.serviceId) ||
      !Object.values(ServiceSlug).includes(input.serviceSlug)
    ) {
      throw new PricingCalculationContextError(
        'SERVICE_INVALID',
        'A valid Catalog service identity is required',
      );
    }
    if (
      input.serviceSlug === ServiceSlug.FULL_MOVING &&
      !isId(input.facts?.packageId)
    ) {
      throw new PricingCalculationContextError(
        'PACKAGE_INVALID',
        'A valid Catalog package identity is required',
      );
    }
    if (manager) return this.calculateWithManager(input, asOf, manager);
    return this.manager.transaction('REPEATABLE READ', (transaction) =>
      this.calculateWithManager(input, asOf, transaction),
    );
  }

  /** Applies trusted line classifications without changing the pre-tax breakdown. */
  async calculateTax(
    input: TaxCalculationInput,
    manager = this.manager,
  ): Promise<TaxCalculationResult> {
    const plan = prepareTaxCalculation(input);
    const candidates = plan.codes.length
      ? await this.taxRates.findCandidates(plan.codes, plan.asOf, manager)
      : [];
    return plan.calculate(candidates);
  }

  private async calculateWithManager(
    input: PricingCalculationInput,
    asOf: Date,
    manager: EntityManager,
  ): Promise<PricingCalculationResult> {
    const { serviceSlug, serviceId } = input;
    const service = await this.catalog.findServiceById(serviceId, { manager });
    if (
      !service?.isActive ||
      service.id !== serviceId ||
      service.slug !== serviceSlug
    ) {
      throw new PricingCalculationContextError(
        'SERVICE_INVALID',
        'The active Catalog service does not match the calculation',
      );
    }

    const effectiveAt = asOf.toISOString();
    const resolve = async (
      rateTypes: readonly RateType[],
      packageOwnership?: { id: number; serviceId: number },
    ) => {
      const uniqueTypes = [...new Set(rateTypes)];
      const packageId = packageOwnership?.id ?? null;
      const candidates = await this.rates.findCandidates(
        { rateTypes: uniqueTypes, serviceId, packageId, asOf },
        manager,
      );
      const selected: Partial<Record<RateType, ResolvedRate>> = {};
      const rateSources = uniqueTypes.map((rateType) => {
        const resolved = resolveRate(
          {
            rateType,
            currencyCode: SUPPORTED_CURRENCY,
            serviceId,
            packageId,
            packageOwnership,
            asOf,
          },
          candidates,
        );
        this.compatibility.assertResolved(rateType, resolved, serviceSlug);
        selected[rateType] = resolved;
        return resolved;
      });
      return { selected, rateSources };
    };

    switch (input.serviceSlug) {
      case ServiceSlug.FURNITURE_MOVING: {
        const plan = prepareFurnitureMoving({
          ...input.facts,
          service: { id: serviceId, slug: input.serviceSlug },
        });
        const { selected, rateSources } = await resolve(plan.rateTypes);
        return {
          serviceSlug: input.serviceSlug,
          asOf: effectiveAt,
          breakdown: plan.calculate(selected),
          rateSources,
        };
      }
      case ServiceSlug.BOX_RENTAL: {
        const plan = prepareBoxRental({
          ...input.facts,
          service: { id: serviceId, slug: input.serviceSlug },
        });
        const { selected, rateSources } = await resolve(plan.rateTypes);
        return {
          serviceSlug: input.serviceSlug,
          asOf: effectiveAt,
          breakdown: plan.calculate(selected),
          rateSources,
        };
      }
      case ServiceSlug.BOX_RENTAL_MOVING: {
        const plan = prepareBoxRentalMoving({
          ...input.facts,
          service: { id: serviceId, slug: input.serviceSlug },
        });
        const { selected, rateSources } = await resolve(plan.rateTypes);
        return {
          serviceSlug: input.serviceSlug,
          asOf: effectiveAt,
          breakdown: plan.calculate(selected),
          rateSources,
        };
      }
      case ServiceSlug.FULL_MOVING: {
        const pkg = await this.catalog.findPackageById(input.facts.packageId, {
          manager,
        });
        if (!pkg?.isActive || pkg.id !== input.facts.packageId) {
          throw new PricingCalculationContextError(
            'PACKAGE_INVALID',
            'An active Catalog package is required',
          );
        }
        if (pkg.serviceId !== serviceId) {
          throw new PricingCalculationContextError(
            'PACKAGE_OWNERSHIP_INVALID',
            'The package must belong to the calculation service',
          );
        }
        const plan = prepareFullMoving({
          ...input.facts,
          service: { id: serviceId, slug: input.serviceSlug },
          package: pkg,
        });
        const { selected, rateSources } = await resolve(plan.rateTypes, {
          id: pkg.id,
          serviceId: pkg.serviceId,
        });
        return {
          serviceSlug: input.serviceSlug,
          asOf: effectiveAt,
          breakdown: plan.calculate(selected),
          rateSources,
        };
      }
    }
  }
}
