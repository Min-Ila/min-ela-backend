import { ServiceComponentCode as Component } from '../../modules/catalog/constants/service-component-code.js';
import { HttpStatus } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { DraftDetailsResponseDto } from '../dto/draft-details-response.dto.js';
import type { OrderEntity } from '../entities/order.entity.js';
import type { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import {
  assertFurnitureMovingQuoteReadiness,
  toLocationFacts,
} from './furniture-moving-quote-facts.js';
import type { OrderDraftPolicy } from './order-catalog.port.js';
import type {
  FullMovingExtra,
  FullMovingQuoteOrderFacts,
} from './order-quote-reader.types.js';
import { projectStorageQuoteSelection } from './storage-quote-selection.js';

const extras: readonly FullMovingExtra[] = [
  Component.PACKING,
  Component.DISASSEMBLY,
  Component.ASSEMBLY,
  Component.ARRANGEMENT,
];

export function projectFullMovingQuoteFacts(
  order: OrderEntity,
  details: DraftDetailsResponseDto,
  policy: OrderDraftPolicy,
  stops: readonly Pick<OrderStopEntity, 'id' | 'stopType'>[],
): FullMovingQuoteOrderFacts {
  assertFurnitureMovingQuoteReadiness(details);
  const pkg = policy.fullMovingPackage;
  const selected = details.extraComponentCodes;
  if (
    !pkg ||
    pkg.id !== order.packageId ||
    pkg.serviceId !== order.serviceId ||
    !policy.serviceActive ||
    policy.packageActive !== true ||
    policy.packageRequiresInspection !== false ||
    ![pkg.includedBoxes, pkg.includedRentalDays].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !Number.isSafeInteger(pkg.includedTrips) ||
    pkg.includedTrips < 1 ||
    (order.status !== OrderStatus.DRAFT &&
      order.status !== OrderStatus.AWAITING_APPROVAL) ||
    new Set(selected).size !== selected.length ||
    selected.some(
      (code) =>
        !extras.some((extra) => extra === code) ||
        !policy.allowedExtraComponentCodes?.includes(code),
    )
  ) {
    throw new BusinessException(
      'QUOTE_FLOW_UNSUPPORTED',
      'The selected package or order configuration is not supported.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const withBoxes = pkg.includedBoxes > 0;
  if (
    stops.length !== (withBoxes ? 4 : 2) ||
    details.stops.length !== stops.length ||
    new Set(stops.map(({ id }) => id)).size !== stops.length
  )
    throw new Error('Expected the persisted package stop plan.');
  const locate = (type: OrderStopType) => {
    const persisted = stops.filter((stop) => stop.stopType === type);
    const matches = details.stops.filter((stop) => stop.stopType === type);
    if (
      persisted.length !== 1 ||
      matches.length !== 1 ||
      !isUUID(persisted[0].id)
    )
      throw new Error('Expected one validated package stop.');
    return { stopId: persisted[0].id, ...toLocationFacts(matches[0]) };
  };
  const origin = locate(OrderStopType.PICKUP);
  const destination = locate(OrderStopType.DROPOFF);
  const { moving, boxDelivery, boxReturn } = details.windows;
  if (!moving || (withBoxes && (!boxDelivery || !boxReturn)))
    throw new Error('Expected the validated package windows.');
  const storage = projectStorageQuoteSelection(details.temporaryStorage, true);
  return {
    orderId: order.id,
    customerId: order.customerId,
    serviceId: order.serviceId,
    serviceSlug: 'full-moving',
    status: order.status,
    version: order.version,
    submissionReady: true,
    package: pkg,
    selectedComponents: extras.filter((code) => selected.includes(code)),
    origin,
    destination,
    movingWindow: moving,
    rental: withBoxes
      ? {
          delivery: locate(OrderStopType.BOX_DELIVERY),
          collection: locate(OrderStopType.BOX_RETURN_PICKUP),
          deliveryWindow: boxDelivery!,
          returnWindow: boxReturn!,
        }
      : null,
    ...(storage ? { storage } : {}),
  };
}
