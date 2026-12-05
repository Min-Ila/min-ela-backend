import { HttpStatus } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { DraftDetailsResponseDto } from '../dto/draft-details-response.dto.js';
import type { OrderStopEntity } from '../entities/order-stop.entity.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import { assertFurnitureMovingQuoteReadiness } from './furniture-moving-quote-facts.js';
import { projectStorageQuoteSelection } from './storage-quote-selection.js';
import type { BoxQuoteOrderFacts } from './order-quote-reader.types.js';

export function projectBoxQuoteFacts(
  order: OrderEntity,
  details: DraftDetailsResponseDto,
  kind: 'BOX_RENTAL' | 'BOX_RENTAL_MOVING',
  persistedStops: readonly Pick<OrderStopEntity, 'id' | 'stopType'>[],
  allowDemoStorage = false,
): BoxQuoteOrderFacts {
  assertFurnitureMovingQuoteReadiness(details);
  const storage = projectStorageQuoteSelection(
    details.temporaryStorage,
    allowDemoStorage,
  );
  const moving = kind === 'BOX_RENTAL_MOVING';
  if (
    order.packageId !== null ||
    details.extraComponentCodes.some((code) => !moving || code !== 'PACKING') ||
    (order.status !== OrderStatus.DRAFT &&
      order.status !== OrderStatus.AWAITING_APPROVAL) ||
    !Number.isInteger(details.boxQuantity) ||
    details.boxQuantity! < 1 ||
    details.stops.length !== (moving ? 4 : 2) ||
    persistedStops.length !== details.stops.length ||
    new Set(persistedStops.map((stop) => stop.id)).size !==
      persistedStops.length ||
    (details.boxCalculator != null &&
      details.boxCalculator.selectedQuantity !== details.boxQuantity)
  ) {
    throw new BusinessException(
      'QUOTE_FLOW_UNSUPPORTED',
      'The rental request is not supported.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const stop = (type: OrderStopType) => {
    const match = details.stops.filter((item) => item.stopType === type);
    const persisted = persistedStops.filter((item) => item.stopType === type);
    if (
      match.length !== 1 ||
      persisted.length !== 1 ||
      !isUUID(persisted[0].id) ||
      !match[0].addressId
    )
      throw new Error('Expected a validated persisted rental stop.');
    const { latitude, longitude } = match[0].snapshot;
    if (
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    )
      throw new Error('Invalid trusted rental location.');
    return { stopId: persisted[0].id, latitude, longitude };
  };
  const { boxDelivery, boxReturn, moving: movingWindow } = details.windows;
  if (!boxDelivery || !boxReturn || (moving && !movingWindow))
    throw new Error('Expected validated rental windows.');
  const base = {
    orderId: order.id,
    customerId: order.customerId,
    version: order.version,
    status: order.status,
    serviceId: order.serviceId,
    submissionReady: true as const,
    boxQuantity: details.boxQuantity!,
    ...(storage ? { storage } : {}),
    calculator: details.boxCalculator ?? null,
    delivery: stop(OrderStopType.BOX_DELIVERY),
    collection: stop(OrderStopType.BOX_RETURN_PICKUP),
    deliveryWindow: boxDelivery,
    returnWindow: boxReturn,
  };
  if (!moving)
    return { ...base, serviceSlug: 'box-rental', packingByCompany: false };
  return {
    ...base,
    serviceSlug: 'box-rental-moving',
    packingByCompany: details.extraComponentCodes.includes('PACKING'),
    origin: stop(OrderStopType.PICKUP),
    destination: stop(OrderStopType.DROPOFF),
    movingWindow: movingWindow!,
  };
}
