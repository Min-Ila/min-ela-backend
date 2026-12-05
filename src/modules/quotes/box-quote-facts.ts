import { HttpStatus } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type {
  RoutingService,
  RouteResult,
} from '../../geography/services/routing.service.js';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import type { BoxQuoteOrderFacts } from '../../orders/services/order-quote-reader.types.js';
import type {
  CustomerQuoteFacts,
  IssueFurnitureQuote,
} from './furniture-quote.contract.js';

// Development-only, deliberately no real warehouse ID/reservation. The fixture
// is an agreed routing origin for the demo, not an actual depot or capacity.
export const DEMO_BOX_DEPOT = Object.freeze({
  latitude: 33.513,
  longitude: 36.292,
});
export const DEMO_BOX_VEHICLE_CAPACITY = 40;
export const BOX_RENTAL_QUOTE_ENGINE_VERSION = 'box-rental-demo-v1';
export const BOX_MOVING_QUOTE_ENGINE_VERSION = 'box-rental-moving-demo-v1';

export function projectBoxQuoteOrder(
  order: BoxQuoteOrderFacts,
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
      order.status !== OrderStatus.AWAITING_APPROVAL)
  )
    throw new BusinessException(
      'ORDER_NOT_QUOTABLE',
      'The order is not ready for quote issuance.',
      HttpStatus.CONFLICT,
    );
  const base = {
    schema_version: 1,
    order_id: order.orderId,
    base_order_version: order.version,
    service_id: order.serviceId,
    box_quantity: order.boxQuantity,
    ...(order.calculator ? { calculator: { ...order.calculator } } : {}),
    // Freeze the provisional depot and capacity together with the order facts.
    depot: DEMO_BOX_DEPOT,
    delivery: { ...order.delivery },
    collection: { ...order.collection },
    delivery_window: { ...order.deliveryWindow },
    return_window: { ...order.returnWindow },
    packing_by_company: order.packingByCompany,
  };
  return order.serviceSlug === 'box-rental-moving'
    ? {
        ...base,
        service_slug: order.serviceSlug,
        safe_vehicle_capacity: DEMO_BOX_VEHICLE_CAPACITY,
        origin: { ...order.origin },
        destination: { ...order.destination },
        moving_window: { ...order.movingWindow },
      }
    : { ...base, service_slug: order.serviceSlug };
}

export type BoxQuoteRoutes = {
  delivery: RouteResult;
  return: RouteResult;
  moving?: RouteResult;
};
export type CustomerQuoteRoutes = RouteResult | BoxQuoteRoutes;
export async function collectCustomerQuoteRoutes(
  order: CustomerQuoteFacts,
  routing: RoutingService,
): Promise<CustomerQuoteRoutes> {
  if (
    order.serviceSlug === 'furniture-moving' ||
    order.serviceSlug === 'full-moving'
  )
    return routing.getRoute(order.origin, order.destination);
  const [delivery, collection, moving] = await Promise.all([
    routing.getRoute(DEMO_BOX_DEPOT, order.delivery),
    routing.getRoute(order.collection, DEMO_BOX_DEPOT),
    order.serviceSlug === 'box-rental-moving'
      ? routing.getRoute(order.origin, order.destination)
      : Promise.resolve(undefined),
  ]);
  return { delivery, return: collection, ...(moving ? { moving } : {}) };
}

export function quoteWindows(order: CustomerQuoteFacts) {
  if (order.serviceSlug === 'full-moving')
    return order.rental
      ? [
          order.rental.deliveryWindow,
          order.movingWindow,
          order.rental.returnWindow,
        ]
      : [order.movingWindow];
  return order.serviceSlug === 'furniture-moving'
    ? [order.movingWindow]
    : [
        order.deliveryWindow,
        ...(order.serviceSlug === 'box-rental-moving'
          ? [order.movingWindow]
          : []),
        order.returnWindow,
      ];
}
