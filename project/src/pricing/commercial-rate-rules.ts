import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import type { RateScope, RateType } from './rate-registry.js';

interface CommercialRule {
  readonly services: readonly string[];
  readonly scope: RateScope;
}

const boxServices = [ServiceSlug.BOX_RENTAL, ServiceSlug.BOX_RENTAL_MOVING];
const furniture = [ServiceSlug.FURNITURE_MOVING];
const fullMoving = [ServiceSlug.FULL_MOVING];
const floorServices = [...furniture, ...fullMoving];
// In Full Moving, the box deposit and settlement tariffs are consumed only when
// the trusted workflow confirms the order has applicable refundable box deposits.
const boxDepositServices = [...boxServices, ...fullMoving];
const fullMovingSurcharge: CommercialRule = {
  services: fullMoving,
  scope: 'SERVICE',
};

// Approved MVP administration policy. The generic resolver retains its broader vocabulary.
const rules: Record<RateType, CommercialRule> = {
  BOX_RENTAL_DAILY: { services: boxServices, scope: 'GENERAL' },
  BOX_DEPOSIT: { services: boxDepositServices, scope: 'GENERAL' },
  BOX_DAMAGE: { services: boxDepositServices, scope: 'GENERAL' },
  BOX_LOSS: { services: boxDepositServices, scope: 'GENERAL' },
  TRANSPORT_DISTANCE: {
    services: [...boxServices, ...furniture, ...fullMoving],
    scope: 'GENERAL',
  },
  TRANSPORT_MINIMUM: { services: boxServices, scope: 'GENERAL' },
  COMPANY_PACKING_PER_BOX: {
    services: [ServiceSlug.BOX_RENTAL_MOVING],
    scope: 'SERVICE',
  },
  FURNITURE_TRIP_BASE: { services: furniture, scope: 'SERVICE' },
  FLOOR_NONE: { services: floorServices, scope: 'SERVICE' },
  FLOOR_PASSENGER: { services: floorServices, scope: 'SERVICE' },
  FLOOR_FREIGHT: { services: floorServices, scope: 'SERVICE' },
  FULL_MOVING_EXTRA_BOX_DAY: fullMovingSurcharge,
  FULL_MOVING_EXTRA_TRIP: fullMovingSurcharge,
  FULL_MOVING_PACKING: fullMovingSurcharge,
  FULL_MOVING_DISASSEMBLY: fullMovingSurcharge,
  FULL_MOVING_ASSEMBLY: fullMovingSurcharge,
  FULL_MOVING_ARRANGEMENT: fullMovingSurcharge,
  PACKAGE_BASE: { services: [ServiceSlug.FULL_MOVING], scope: 'PACKAGE' },
};

export function getCommercialRateRule(rateType: RateType): CommercialRule {
  return rules[rateType];
}
