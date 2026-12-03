import { z } from 'zod';
import type { EntityManager } from 'typeorm';

import type {
  DraftAddressSelectionResponseDto,
  DraftAddressSelectionsResponseDto,
  DraftDetailsResponseDto,
} from '../dto/draft-details-response.dto.js';
import type { DraftContactsDto } from '../dto/draft-contacts.dto.js';
import type { OrderSummaryResponseDto } from '../dto/order-summary-response.dto.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import { TransportMode } from '../enums/transport-mode.enum.js';
import type {
  DraftAddressField,
  DraftRuleState,
} from '../validators/draft-rules.types.js';
import { readDraftConfig } from './draft-request-config.js';
import { reviewDraftRequirements } from './draft-requirements.js';
import { getStopPlan, inspectDraftStops } from './draft-stops.js';
import type { OrderCatalogPort } from './order-catalog.port.js';
import type { OrderGeographyPort } from './order-geography.port.js';

const ADDRESS_SLOT: Record<
  DraftAddressField,
  keyof DraftAddressSelectionsResponseDto
> = {
  originAddressId: 'origin',
  destinationAddressId: 'destination',
  boxDeliveryAddressId: 'boxDelivery',
  boxReturnAddressId: 'boxReturn',
};
const CONTACT_SLOT: Record<OrderStopType, keyof DraftContactsDto> = {
  [OrderStopType.BOX_DELIVERY]: 'boxDelivery',
  [OrderStopType.PICKUP]: 'pickup',
  [OrderStopType.DROPOFF]: 'dropoff',
  [OrderStopType.BOX_RETURN_PICKUP]: 'boxReturnPickup',
};

/** An allowlist, not the persisted address_snapshot schema. Unknown fields
 * from the adapter are stripped, and invalid field types fail closed.
 */
const addressViewSchema = z.object({
  label: z.string().min(1).max(50),
  addressLine: z.string().min(1).max(500),
  areaId: z.string().regex(/^[1-9][0-9]*$/),
  areaName: z.string().optional(),
  governorateName: z.string().optional(),
  building: z.string().max(100).nullable(),
  floorNo: z.number().int().min(-32768).max(32767),
  elevatorType: z.string().min(1),
  propertyType: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accessNotes: z.string().nullable(),
});

/** Called only after an owned DRAFT is loaded. Uses the caller's consistent
 * database snapshot, no write, no new address resolution or routing.
 */
export async function readDraftDetails(
  manager: EntityManager,
  order: OrderEntity,
  catalog: OrderCatalogPort,
  geography: OrderGeographyPort,
  now: Date,
): Promise<Omit<DraftDetailsResponseDto, keyof OrderSummaryResponseDto>> {
  const policy = await catalog.resolveDraftPolicy(
    order.serviceId,
    order.packageId,
    manager,
    'read',
  );
  const stops = await manager.getRepository(OrderStopEntity).find({
    where: { orderId: order.id },
    order: { sequenceNo: 'ASC', id: 'ASC' },
  });
  const box =
    policy.kind === 'BOX_RENTAL' ||
    policy.kind === 'BOX_RENTAL_MOVING' ||
    policy.kind === 'FULL_MOVING'
      ? await manager
          .getRepository(OrderBoxDetailsEntity)
          .findOneBy({ orderId: order.id })
      : null;
  const property =
    policy.kind === 'FULL_MOVING'
      ? await manager
          .getRepository(OrderPropertyDetailsEntity)
          .findOneBy({ orderId: order.id })
      : null;
  const transport =
    policy.kind === 'FURNITURE_MOVING'
      ? await manager
          .getRepository(OrderTransportDetailsEntity)
          .findOneBy({ orderId: order.id })
      : null;
  if (transport && transport.transportMode !== TransportMode.TRIP_BASED) {
    throw new Error('Unexpected Furniture Moving transport mode');
  }

  const config = readDraftConfig(order.requestConfig);
  // Draft responses expose the count implied by the customer's choice. The
  // persisted value is still passed to readiness rules below so stale data is
  // reported instead of silently treated as valid.
  const draftTripCount =
    policy.kind === 'FURNITURE_MOVING'
      ? config.inspectionRequested === false
        ? 1
        : null
      : (transport?.tripCount ?? null);
  const state = inspectDraftStops(policy, stops, config);
  const plan = getStopPlan(policy);
  const applicable = new Set(plan.map((def) => def.stopType));
  const contacts: DraftContactsDto = { ...config.pendingContacts };
  const views = new Map<OrderStopType, DraftAddressSelectionResponseDto>();
  const stopViews = stops.map((stop) => {
    const snapshot = addressViewSchema.parse(
      geography.projectDraftAddressSnapshot(stop.addressSnapshot),
    );
    const selection = { addressId: stop.addressId, snapshot };
    views.set(stop.stopType, selection);
    const key = CONTACT_SLOT[stop.stopType];
    if (!key || contacts[key] !== undefined)
      throw new Error('Duplicate or invalid persisted contact source');
    contacts[key] = {
      contactName: stop.contactName,
      contactPhone: stop.contactPhone,
    };
    if ((stop.windowStartAt === null) !== (stop.windowEndAt === null)) {
      throw new Error('Incomplete persisted stop window');
    }
    return {
      ...selection,
      stopType: stop.stopType,
      sequenceNo: stop.sequenceNo,
      applicable: applicable.has(stop.stopType),
      window:
        stop.windowStartAt && stop.windowEndAt
          ? {
              startAt: stop.windowStartAt.toISOString(),
              endAt: stop.windowEndAt.toISOString(),
            }
          : null,
      contactName: stop.contactName,
      contactPhone: stop.contactPhone,
    };
  });

  const addresses: DraftAddressSelectionsResponseDto = {};
  for (const [field, selected] of state.selectedAddresses) {
    const selection = views.get(selected.stopType);
    if (!selection)
      throw new Error('Persisted logical address could not be mapped');
    addresses[ADDRESS_SLOT[field]] = selection;
  }

  const propertyDetails = property
    ? {
        areaM2: property.areaM2 === null ? null : Number(property.areaM2),
        roomsCount: property.roomsCount,
      }
    : null;
  const ruleState: DraftRuleState = {
    addressFields: state.addressFields,
    packageId: order.packageId,
    propertyDetails: propertyDetails ?? undefined,
    boxQuantity: box?.quantity,
    tripCount: transport?.tripCount,
    windows: state.windows,
    inspectionRequested: config.inspectionRequested,
    extraComponentCodes: config.extraComponentCodes,
    temporaryStorage: config.temporaryStorage,
  };
  const requirements = await reviewDraftRequirements(
    manager,
    catalog,
    policy,
    ruleState,
    state.issues,
    state.originSnapshot,
    now,
  );

  return {
    customerNotes: order.customerNotes,
    addresses,
    stops: stopViews,
    windows: state.windows,
    contacts,
    boxQuantity: box?.quantity ?? null,
    propertyDetails,
    tripCount: draftTripCount,
    inspectionRequested: config.inspectionRequested ?? null,
    extraComponentCodes: config.extraComponentCodes ?? [],
    temporaryStorage: config.temporaryStorage ?? { requested: false },
    requirements: {
      missingFields: requirements.missingFields,
      issues: requirements.issues.map(({ code, field, message }) => ({
        code,
        field,
        message,
      })),
    },
  };
}
