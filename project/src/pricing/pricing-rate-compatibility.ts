import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { CatalogReader } from '../catalog/catalog-reader.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { validateRateInputStructure } from './pricing-admin.dto.js';
import type { RateScope, RateType } from './rate-registry.js';
import type { ResolvedRate } from './rate-resolver.js';

type Code =
  | 'RATE_SERVICE_NOT_FOUND'
  | 'RATE_PACKAGE_NOT_FOUND'
  | 'RATE_PACKAGE_SERVICE_MISMATCH'
  | 'RATE_SERVICE_INCOMPATIBLE'
  | 'RATE_SCOPE_INCOMPATIBLE'
  | 'RATE_COMPONENT_INCOMPATIBLE'
  | 'RATE_ZONE_PROHIBITED';

export class RateCompatibilityError extends Error {
  constructor(
    readonly code: Code,
    message: string,
  ) {
    super(message);
    this.name = 'RateCompatibilityError';
  }
}

function assertServiceCompatible(
  rule: ReturnType<typeof getCommercialRateRule>,
  slug: string,
): void {
  if (!rule.services.includes(slug)) {
    throw new RateCompatibilityError(
      'RATE_SERVICE_INCOMPATIBLE',
      'This service cannot use the tariff',
    );
  }
}

function assertCommercialBinding(
  rule: ReturnType<typeof getCommercialRateRule>,
  scope: RateScope,
  rate: {
    readonly deliveryZoneId: number | null;
    readonly componentId: number | null;
  },
): void {
  if (scope !== rule.scope) {
    throw new RateCompatibilityError(
      'RATE_SCOPE_INCOMPATIBLE',
      'The tariff requires its approved commercial scope',
    );
  }
  if (rate.deliveryZoneId !== null) {
    throw new RateCompatibilityError(
      'RATE_ZONE_PROHIBITED',
      'The MVP tariff applies globally',
    );
  }

  if (rate.componentId !== null) {
    throw new RateCompatibilityError(
      'RATE_COMPONENT_INCOMPATIBLE',
      'The MVP tariff has no component binding',
    );
  }
}

@Injectable()
export class PricingRateCompatibility {
  constructor(private readonly catalog: CatalogReader) {}

  /** The resolver has already validated identity, unit, currency and ownership. */
  assertResolved(
    type: RateType,
    resolved: ResolvedRate,
    serviceSlug: string,
  ): void {
    const rule = getCommercialRateRule(type);
    assertCommercialBinding(rule, resolved.scope, resolved.rate);
    assertServiceCompatible(rule, serviceSlug);
  }

  /**
   * Validate a prospective administrative rate without writing it.
   * If a consuming service is known, supply its ID even for a GENERAL rate.
   * The same caller manager is used for every Catalog read.
   */
  async validate(
    input: unknown,
    manager: EntityManager,
    consumingServiceId?: number,
  ) {
    const rate = validateRateInputStructure(input);
    const rule = getCommercialRateRule(rate.rateType);
    const scope =
      rate.packageId !== null
        ? 'PACKAGE'
        : rate.serviceId !== null
          ? 'SERVICE'
          : 'GENERAL';

    assertCommercialBinding(rule, scope, rate);

    const pkg =
      rate.packageId === null
        ? null
        : await this.catalog.findPackageById(rate.packageId, { manager });
    if (rate.packageId !== null && !pkg) {
      throw new RateCompatibilityError(
        'RATE_PACKAGE_NOT_FOUND',
        'Catalog package does not exist',
      );
    }
    if (
      pkg &&
      consumingServiceId !== undefined &&
      pkg.serviceId !== consumingServiceId
    ) {
      throw new RateCompatibilityError(
        'RATE_PACKAGE_SERVICE_MISMATCH',
        'The package belongs to another service',
      );
    }
    if (
      rate.serviceId !== null &&
      consumingServiceId !== undefined &&
      rate.serviceId !== consumingServiceId
    ) {
      throw new RateCompatibilityError(
        'RATE_SERVICE_INCOMPATIBLE',
        'The rate belongs to another service',
      );
    }

    const serviceId = pkg?.serviceId ?? rate.serviceId ?? consumingServiceId;
    if (serviceId !== undefined) {
      const service = await this.catalog.findServiceById(serviceId, {
        manager,
      });
      if (!service)
        throw new RateCompatibilityError(
          'RATE_SERVICE_NOT_FOUND',
          'Catalog service does not exist',
        );
      assertServiceCompatible(rule, service.slug);
    }

    return rate;
  }
}
