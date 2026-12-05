import { HttpStatus } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import type { FullMovingQuoteOrderFacts } from '../../orders/services/order-quote-reader.types.js';
import type { IssueFurnitureQuote } from './furniture-quote.contract.js';

export const FULL_MOVING_QUOTE_ENGINE_VERSION = 'full-moving-demo-v1';

export function projectFullMovingQuoteOrder(
  order: FullMovingQuoteOrderFacts,
  command: Pick<IssueFurnitureQuote, 'orderId' | 'expectedVersion'>,
) {
  if (order.orderId !== command.orderId || !isUUID(order.customerId))
    throw new BusinessException(
      'QUOTE_ORDER_INVALID',
      'Invalid authorized order.',
      HttpStatus.FORBIDDEN,
    );
  if (order.version !== command.expectedVersion)
    throw new BusinessException(
      'ORDER_VERSION_CONFLICT',
      'The order changed before quote issuance.',
      HttpStatus.CONFLICT,
    );
  if (
    !order.submissionReady ||
    (order.status !== OrderStatus.DRAFT &&
      order.status !== OrderStatus.AWAITING_APPROVAL) ||
    order.package.serviceId !== order.serviceId ||
    order.package.includedBoxes > 0 !== (order.rental !== null)
  )
    throw new BusinessException(
      'ORDER_NOT_QUOTABLE',
      'The order is not ready for quote issuance.',
      HttpStatus.CONFLICT,
    );
  // This is a development-only deposit decision. No inventory allocation or
  // deposit collection happens here. Freeze it with the package and all phases.
  return {
    schema_version: 1,
    order_id: order.orderId,
    base_order_version: order.version,
    service_id: order.serviceId,
    service_slug: order.serviceSlug,
    package: { ...order.package },
    selected_components: [...order.selectedComponents],
    deposit_applicability: order.rental
      ? ('REQUIRED' as const)
      : ('NOT_APPLICABLE' as const),
    origin: { ...order.origin },
    destination: { ...order.destination },
    moving_window: { ...order.movingWindow },
    ...(order.rental
      ? {
          rental: {
            delivery: { ...order.rental.delivery },
            collection: { ...order.rental.collection },
            delivery_window: { ...order.rental.deliveryWindow },
            return_window: { ...order.rental.returnWindow },
          },
        }
      : {}),
  };
}
