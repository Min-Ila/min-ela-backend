import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { validateRateInputStructure } from './pricing-admin.dto.js';
import type { RateScope, RateType } from './rate-registry.js';

interface CommercialRule {
  services: readonly string[];
  scope: RateScope;
}

const boxServices = [ServiceSlug.BOX_RENTAL, ServiceSlug.BOX_RENTAL_MOVING];
const furniture = [ServiceSlug.FURNITURE_MOVING];

// Approved MVP administration policy. The generic resolver retains its broader vocabulary.
const rules: Record<RateType, CommercialRule> = {
  BOX_RENTAL_DAILY: { services: boxServices, scope: 'GENERAL' },
  BOX_DEPOSIT: { services: boxServices, scope: 'GENERAL' },
  BOX_DAMAGE: { services: boxServices, scope: 'GENERAL' },
  BOX_LOSS: { services: boxServices, scope: 'GENERAL' },
  TRANSPORT_DISTANCE: {
    services: [...boxServices, ...furniture],
    scope: 'GENERAL',
  },
  TRANSPORT_MINIMUM: { services: boxServices, scope: 'GENERAL' },
  COMPANY_PACKING_PER_BOX: {
    services: [ServiceSlug.BOX_RENTAL_MOVING],
    scope: 'SERVICE',
  },
  FURNITURE_TRIP_BASE: { services: furniture, scope: 'SERVICE' },
  FLOOR_NONE: { services: furniture, scope: 'SERVICE' },
  FLOOR_PASSENGER: { services: furniture, scope: 'SERVICE' },
  FLOOR_FREIGHT: { services: furniture, scope: 'SERVICE' },
  PACKAGE_BASE: { services: [ServiceSlug.FULL_MOVING], scope: 'PACKAGE' },
};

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

function assertServiceCompatible(rule: CommercialRule, slug: string): void {
  if (!rule.services.includes(slug)) {
    throw new RateCompatibilityError(
      'RATE_SERVICE_INCOMPATIBLE',
      'This service cannot use the tariff',
    );
  }
}

@Injectable()
export class PricingRateCompatibility {
  constructor(private readonly catalog: CatalogReader) {}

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
    const rule = rules[rate.rateType];
    const scope =
      rate.packageId !== null
        ? 'PACKAGE'
        : rate.serviceId !== null
          ? 'SERVICE'
          : 'GENERAL';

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
