import { isDeepStrictEqual } from 'node:util';
import type { EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import type { DraftAddressField } from '../validators/draft-rules.types.js';
import type { DraftIssue } from '../validators/draft-rules.types.js';
import type {
  OrderGeographyPort,
  ResolvedOrderAddress,
} from './order-geography.port.js';

// Compare the operational facts, not cosmetic labels or display names.
const MATERIAL_FIELDS = [
  'schema_version',
  'areaId',
  'governorateId',
  'deliveryZoneId',
  'addressLine',
  'building',
  'latitude',
  'longitude',
  'floorNo',
  'elevatorType',
  'propertyType',
  'accessNotes',
] as const;

const CORRECTABLE_ERRORS = new Set([
  'ADDRESS_NOT_FOUND',
  'AREA_NOT_FOUND',
  'LOCATION_NOT_COVERED',
  'LOCATION_OUTSIDE_AREA',
]);

/** Recheck the two saved moving stops in the caller's transaction.
 * Never update snapshots or turn infrastructure failures into draft issues.
 * Missing stops are already handled by the existing draft requirements.
 */
export async function reviewFurnitureMovingQuoteAddresses(
  manager: EntityManager,
  customerId: string,
  stops: readonly OrderStopEntity[],
  geography: OrderGeographyPort,
  plan: readonly { stopType: OrderStopType; address: DraftAddressField }[] = [
    { stopType: OrderStopType.PICKUP, address: 'originAddressId' },
    { stopType: OrderStopType.DROPOFF, address: 'destinationAddressId' },
  ],
): Promise<DraftIssue[]> {
  const issues: DraftIssue[] = [];
  const resolved = new Map<string, ResolvedOrderAddress | BusinessException>();

  for (const stop of stops) {
    const definition = plan.find((item) => item.stopType === stop.stopType);
    if (!definition) continue;
    const field = 'addresses.' + definition.address;

    if (stop.addressId === null) {
      issues.push({
        code: 'ADDRESS_RESELECTION_REQUIRED',
        field,
        message: 'Select the address again before requesting a quote.',
      });
      continue;
    }

    const key = stop.addressId.toLowerCase();
    let current = resolved.get(key);

    if (!current) {
      try {
        current = await geography.resolveOwnedCoveredAddress(
          stop.addressId,
          customerId,
          manager,
        );
      } catch (error) {
        if (
          !(error instanceof BusinessException) ||
          error.getStatus() >= 500 ||
          !CORRECTABLE_ERRORS.has(error.code)
        ) {
          throw error;
        }
        current = error;
      }
      resolved.set(key, current);
    }

    if (current instanceof BusinessException) {
      issues.push({
        code: current.code,
        field,
        message: 'Select an available, covered address.',
      });
      continue;
    }

    if (current.addressId.toLowerCase() !== key) {
      throw new Error('Geography returned another address');
    }

    const changed = MATERIAL_FIELDS.some(
      (name) =>
        !isDeepStrictEqual(stop.addressSnapshot[name], current.snapshot[name]),
    );

    if (changed) {
      issues.push({
        code: 'ADDRESS_RESELECTION_REQUIRED',
        field,
        message: 'Address details have changed. Select the address again.',
      });
    }
  }

  return issues;
}
