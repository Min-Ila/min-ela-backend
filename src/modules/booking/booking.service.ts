import { HttpStatus, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { RoutingService } from '../../geography/services/routing.service.js';
import {
  IdempotencyService,
  QUOTE_ACCEPT_SCOPE,
} from '../../idempotency/idempotency.service.js';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import { OrdersService } from '../../orders/services/orders.service.js';
import { demoExecutionScope } from '../../orders/services/demo-order-execution.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import type {
  IssueFurnitureQuote,
  CustomerQuoteFacts,
} from '../quotes/furniture-quote.contract.js';
import {
  collectCustomerQuoteRoutes,
  quoteWindows,
} from '../quotes/box-quote-facts.js';
import { QuotesService } from '../quotes/services/quotes.service.js';
import { DemoBookingResources } from './demo-booking-resources.js';
import type { OrderConfirmationDto } from './order-confirmation.dto.js';

type AcceptCommand = IssueFurnitureQuote & {
  readonly quoteId: string;
  readonly requestHash: string;
  readonly consent: true;
};
const noReplay = Symbol('rollback preflight receipt');

@Injectable()
export class BookingService {
  constructor(
    private readonly source: DataSource,
    private readonly demo: DemoCustomerFlowPolicy,
    private readonly orders: OrdersService,
    private readonly quotes: QuotesService,
    private readonly routing: RoutingService,
    private readonly resources: DemoBookingResources,
    private readonly idempotency: IdempotencyService,
  ) {}

  async accept(command: AcceptCommand): Promise<OrderConfirmationDto> {
    this.demo.assertEnabled();
    if (
      !isUUID(command.orderId) ||
      !isUUID(command.quoteId) ||
      !isUUID(command.requestId, '4') ||
      command.consent !== true ||
      !Number.isInteger(command.expectedVersion) ||
      command.expectedVersion < 1 ||
      command.expectedVersion > 2147483647 ||
      !/^[0-9a-fA-F]{64}$/.test(command.requestHash)
    ) {
      throw new BusinessException(
        'QUOTE_ACCEPT_INPUT_INVALID',
        'Valid quote, order version, request hash and explicit consent are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const input = {
      ...command,
      orderId: command.orderId.toLowerCase(),
      quoteId: command.quoteId.toLowerCase(),
      requestHash: command.requestHash.toLowerCase(),
    };
    const request = this.idempotency.identify(
      input.identity.auth0Id,
      QUOTE_ACCEPT_SCOPE,
      input.idempotencyKey,
      [
        input.orderId,
        input.quoteId,
        String(input.expectedVersion),
        input.requestHash,
        'true',
      ],
    );
    let prepared: CustomerQuoteFacts | undefined;
    // Replays must not depend on the now-confirmed order state or OSRM health.
    try {
      return await this.source.transaction(async (manager) => {
        const { replay } = await this.begin(manager, request, input);
        if (replay) return replay;
        prepared = await this.lockOrder(manager, input);
        await this.quotes.lockFinalForAcceptance(
          manager,
          input,
          prepared,
          input.quoteId,
          input.requestHash,
        );
        throw noReplay;
      });
    } catch (error) {
      if (error !== noReplay) throw error;
    }
    if (!prepared) throw new Error('Missing prepared order');

    // No external routing call inside a database transaction.
    const route = await collectCustomerQuoteRoutes(prepared, this.routing);

    try {
      return await this.source.transaction(
        'REPEATABLE READ',
        async (manager) => {
          const { record, replay } = await this.begin(manager, request, input);
          if (replay) return replay;
          const order = await this.lockOrder(manager, input);
          const quote = await this.quotes.lockFinalForAcceptance(
            manager,
            input,
            order,
            input.quoteId,
            input.requestHash,
          );
          // The order hash is checked before and after routing, so changed facts
          // cannot reuse this route or the customer's earlier consent.
          await this.quotes.verifyAcceptancePrice(
            manager,
            input,
            order,
            quote,
            route,
          );
          const [firstWindow, ...otherWindows] = quoteWindows(order);
          const now = new Date();
          const resourceConfirmation = this.resources.confirm(firstWindow, now);
          for (const window of otherWindows)
            this.resources.confirm(window, now);
          const { acceptedAt, agreementSummary } =
            await this.quotes.markAccepted(
              manager,
              quote,
              order.customerId,
              input.requestId,
              resourceConfirmation,
            );
          const confirmed = await this.orders.markQuoteConfirmed(
            input.identity,
            order.orderId,
            order.version,
            quote.id,
            acceptedAt,
            input.requestId,
            manager,
            demoExecutionScope(order, resourceConfirmation),
          );
          const result = { ...confirmed, agreementSummary };
          await this.idempotency.complete(
            manager,
            record.id,
            order.customerId,
            HttpStatus.OK,
            result,
          );
          return result;
        },
      );
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        ['40001', '40P01'].includes(
          (error.driverError as { code?: string }).code ?? '',
        )
      ) {
        throw new BusinessException(
          'BOOKING_CONFLICT',
          'The booking changed concurrently. Retry with the same key.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  private async begin(
    manager: EntityManager,
    request: ReturnType<IdempotencyService['identify']>,
    input: AcceptCommand,
  ) {
    const owned = await this.orders.getOwnedQuoteOrderReference(
      input.identity,
      input.orderId,
      P.QUOTES_ACCEPT.code,
      manager,
    );
    const record = await this.idempotency.begin(manager, request);
    this.idempotency.assertMatchingRequest(record, request);
    const stored = this.idempotency.response<OrderConfirmationDto>(record);
    if (
      stored &&
      (record.userId !== owned.customerId || stored.status !== HttpStatus.OK)
    ) {
      throw new BusinessException(
        'QUOTE_REPLAY_INVALID',
        'The stored confirmation cannot be replayed',
        HttpStatus.CONFLICT,
      );
    }
    return { record, replay: stored?.body };
  }
  private async lockOrder(manager: EntityManager, input: AcceptCommand) {
    const order = await this.orders.getCustomerQuoteOrderFacts(
      input.identity,
      input.orderId,
      input.expectedVersion,
      manager,
      P.QUOTES_ACCEPT.code,
    );
    if (order.version >= 2147483647) {
      throw new BusinessException(
        'ORDER_VERSION_EXHAUSTED',
        'Order version is exhausted',
        HttpStatus.CONFLICT,
      );
    }
    if (order.status !== OrderStatus.AWAITING_APPROVAL) {
      throw new BusinessException(
        'ORDER_CONFIRMATION_CONFLICT',
        'The order is not awaiting approval',
        HttpStatus.CONFLICT,
      );
    }
    return order;
  }
}
