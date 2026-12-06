import type { EntityManager } from 'typeorm';

import type { OrderDetailsResponseDto } from '../dto/order-details-response.dto.js';
import type { OrderSummaryResponseDto } from '../dto/order-summary-response.dto.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { projectDraftStorage } from '../validators/draft-storage.js';
import { demoStorageMilestone } from './demo-order-execution.js';
import { readDraftConfig } from './draft-request-config.js';
import { projectSavedOrderAddress } from './order-address-view.js';
import type { OrderGeographyPort } from './order-geography.port.js';

/**
 * Called only after the service checks ownership and read permission, in the
 * same consistent transaction as the parent. Never re-evaluate old orders
 * against the current Catalog, Geography coverage, or current date.
 */
export async function readProgressedOrderDetails(
  manager: EntityManager,
  order: OrderEntity,
  geography: OrderGeographyPort,
  demoEnabled = false,
): Promise<Omit<OrderDetailsResponseDto, keyof OrderSummaryResponseDto>> {
  if (order.status === OrderStatus.DRAFT) {
    throw new Error('Progressed order reader requires a non-DRAFT order');
  }
  const config = readDraftConfig(order.requestConfig);
  const stops = await manager.getRepository(OrderStopEntity).find({
    where: { orderId: order.id },
    order: { sequenceNo: 'ASC', id: 'ASC' },
  });
  const box = await manager
    .getRepository(OrderBoxDetailsEntity)
    .findOneBy({ orderId: order.id });
  const property = await manager
    .getRepository(OrderPropertyDetailsEntity)
    .findOneBy({ orderId: order.id });
  const transport = await manager
    .getRepository(OrderTransportDetailsEntity)
    .findOneBy({ orderId: order.id });

  return {
    stops: stops.map((stop) => {
      if ((stop.windowStartAt === null) !== (stop.windowEndAt === null)) {
        throw new Error('Incomplete persisted stop window');
      }
      return {
        stopType: stop.stopType,
        sequenceNo: stop.sequenceNo,
        addressId: stop.addressId,
        snapshot: projectSavedOrderAddress(geography, stop.addressSnapshot),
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
    }),
    requestDetails: {
      customerNotes: order.customerNotes,
      boxQuantity: box?.quantity ?? null,
      ...(config.boxCalculator ? { boxCalculator: config.boxCalculator } : {}),
      propertyDetails: property
        ? {
            areaM2: property.areaM2 === null ? null : Number(property.areaM2),
            roomsCount: property.roomsCount,
          }
        : null,
      // After submission/assessment use the persisted trip count, not the
      // count implied by the editable draft's inspection choice.
      tripCount: transport?.tripCount ?? null,
      inspectionRequested: config.inspectionRequested ?? null,
      extraComponentCodes: config.extraComponentCodes ?? [],
      temporaryStorage: projectDraftStorage(config.temporaryStorage),
      ...(config.pendingWindows
        ? { pendingWindows: config.pendingWindows }
        : {}),
      ...(config.pendingContacts
        ? { pendingContacts: config.pendingContacts }
        : {}),
    },
    milestones: {
      confirmedAt: order.confirmedAt?.toISOString() ?? null,
      completedAt: order.completedAt?.toISOString() ?? null,
      closedAt: order.closedAt?.toISOString() ?? null,
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
      storageCompletedAt:
        order.storageCompletedAt?.toISOString() ??
        demoStorageMilestone(order, config.demoExecution, demoEnabled) ??
        null,
    },
    // Do not invent action permission, quote, billing or deposit data.
    allowedActions: [],
  };
}
