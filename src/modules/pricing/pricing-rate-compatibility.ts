import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { CatalogReader } from '../catalog/catalog-reader.js';
import { ServiceComponentCode as Component } from '../catalog/constants/service-component-code.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { validateRateInputStructure } from './pricing-admin.dto.js';
import type { RateScope, RateType } from './rate-registry.js';

interface CommercialRule {
  services: readonly string[];
  scope?: RateScope;
  globalOnly?: true;
  component?: Component;
}

const boxServices = [ServiceSlug.BOX_RENTAL, ServiceSlug.BOX_RENTAL_MOVING];
const furniture = [ServiceSlug.FURNITURE_MOVING];
const moving = [...furniture, ServiceSlug.FULL_MOVING];

// MVP Addendum, Boxes and Transport / Full Moving. An absent scope means
// the tariff's commercial scope is still pending, even for a known service.
const rules: Record<RateType, CommercialRule> = {
  BOX_RENTAL_DAILY: {
    services: boxServices,
    scope: 'GENERAL',
    globalOnly: true,
    component: Component.BOX_RENTAL,
  },
  TRANSPORT_DISTANCE: {
    services: [...boxServices, ...moving],
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  TRANSPORT_MINIMUM: {
    services: boxServices,
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  BOX_DEPOSIT: { services: boxServices, component: Component.BOX_RENTAL },
  BOX_DAMAGE: {
    services: [ServiceSlug.BOX_RENTAL],
    component: Component.BOX_RENTAL,
  },
  BOX_LOSS: {
    services: [ServiceSlug.BOX_RENTAL],
    component: Component.BOX_RENTAL,
  },
  COMPANY_PACKING_PER_BOX: {
    services: [ServiceSlug.BOX_RENTAL_MOVING],
    scope: 'SERVICE',
    globalOnly: true,
    component: Component.PACKING,
  },
  FURNITURE_TRIP_BASE: {
    services: furniture,
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  FLOOR_NONE: {
    services: moving,
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  FLOOR_PASSENGER: {
    services: moving,
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  FLOOR_FREIGHT: {
    services: moving,
    globalOnly: true,
    component: Component.TRANSPORTATION,
  },
  PACKAGE_BASE: {
    services: [ServiceSlug.FULL_MOVING],
    scope: 'PACKAGE',
    globalOnly: true,
  },
};

type Code =
  | 'RATE_SERVICE_NOT_FOUND'
  | 'RATE_PACKAGE_NOT_FOUND'
  | 'RATE_COMPONENT_NOT_FOUND'
  | 'RATE_PACKAGE_SERVICE_MISMATCH'
  | 'RATE_SERVICE_INCOMPATIBLE'
  | 'RATE_SCOPE_INCOMPATIBLE'
  | 'RATE_COMPONENT_INCOMPATIBLE'
  | 'RATE_ZONE_PROHIBITED'
  | 'RATE_ZONE_LOOKUP_UNAVAILABLE'
  | 'RATE_SCOPE_POLICY_UNRESOLVED'
  | 'RATE_COMPONENT_BINDING_UNRESOLVED';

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

    if (rule.scope && scope !== rule.scope) {
      throw new RateCompatibilityError(
        'RATE_SCOPE_INCOMPATIBLE',
        'The tariff requires its approved commercial scope',
      );
    }
    if (rate.deliveryZoneId !== null && rule.globalOnly) {
      throw new RateCompatibilityError(
        'RATE_ZONE_PROHIBITED',
        'The MVP tariff applies globally',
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

    if (rate.componentId !== null) {
      const component = await this.catalog.findComponentById(rate.componentId, {
        manager,
      });
      if (!component)
        throw new RateCompatibilityError(
          'RATE_COMPONENT_NOT_FOUND',
          'Catalog component does not exist',
        );
      if (rule.component && component.code !== rule.component) {
        throw new RateCompatibilityError(
          'RATE_COMPONENT_INCOMPATIBLE',
          'The component code is incompatible with the tariff',
        );
      }
    }

    if (rate.deliveryZoneId !== null) {
      throw new RateCompatibilityError(
        'RATE_ZONE_LOOKUP_UNAVAILABLE',
        'A public delivery-zone lookup is required',
      );
    }
    if (!rule.scope) {
      throw new RateCompatibilityError(
        'RATE_SCOPE_POLICY_UNRESOLVED',
        'The commercial scope for this tariff is pending approval',
      );
    }
    if (rate.componentId !== null) {
      throw new RateCompatibilityError(
        'RATE_COMPONENT_BINDING_UNRESOLVED',
        'The component-ID binding for this tariff is pending approval',
      );
    }
    return rate;
  }
}
