import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import type { RateScope, RateType } from './rate-registry.js';

interface CommercialRule {
  readonly services: readonly string[];
  readonly scope: RateScope;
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

export function getCommercialRateRule(rateType: RateType): CommercialRule {
  return rules[rateType];
}
