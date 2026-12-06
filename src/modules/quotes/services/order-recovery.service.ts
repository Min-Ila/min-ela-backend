import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';

import {
  AuditCorrelation,
  userAuditContext,
} from '../../../audit/audit-event.js';
import { AuditService } from '../../../audit/audit.service.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import {
  IdempotencyService,
  ORDER_RESCHEDULING_RECOVERY_SCOPE,
} from '../../../idempotency/idempotency.service.js';
import type { OrderSummaryResponseDto } from '../../../orders/dto/order-summary-response.dto.js';
import { OrderStatus } from '../../../orders/enums/order-status.enum.js';
import { OrderQuoteReader } from '../../../orders/services/order-quote-reader.js';
import type { RecoverableQuoteOrderReference } from '../../../orders/services/order-quote-reader.types.js';
import { QuoteEntity } from '../entities/quote.entity.js';
import { QuoteStatus } from '../quote.enums.js';

export interface RecoverForReschedulingCommand {
  readonly identity: JwtIdentity;
  readonly orderId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string | undefined;
  readonly requestId: string;
}

/**
 * ORD-01 (DEC-01). Return an unconfirmed quoted order whose appointment has
 * passed to DRAFT under the same order ID. Orders owns eligibility and the
 * order mutation; Quotes withdraws the still-active offer so it can never be
 * accepted. Issued quote content, rejected and earlier terminal quotes, status
 * history and Audit are never rewritten. One transaction commits the order,
 * quote, history, Audit and idempotency receipt together.
 */
@Injectable()
export class OrderRecoveryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly orders: OrderQuoteReader,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async recoverForRescheduling(
    command: RecoverForReschedulingCommand,
  ): Promise<OrderSummaryResponseDto> {
    const orderId = command.orderId.toLowerCase();
    const request = this.idempotency.identify(
      command.identity.auth0Id,
      ORDER_RESCHEDULING_RECOVERY_SCOPE,
      command.idempotencyKey,
      [orderId, String(command.expectedVersion)],
    );
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Authorize the owner before replaying a stored result.
        const owned = await this.orders.readOwnedForRecovery(
          orderId,
          command.identity,
          manager,
        );
        const record = await this.idempotency.begin(manager, request);
        this.idempotency.assertMatchingRequest(record, request);
        const stored =
          this.idempotency.response<OrderSummaryResponseDto>(record);
        if (stored) {
          if (
            record.userId !== owned.customerId ||
            stored.status !== HttpStatus.OK ||
            stored.body.id !== owned.orderId
          ) {
            throw new BusinessException(
              'ORDER_RECOVERY_REPLAY_INVALID',
              'The stored recovery result cannot be replayed',
              HttpStatus.CONFLICT,
            );
          }
          return stored.body;
        }

        const order = await this.orders.lockForRecovery(
          orderId,
          command.identity,
          command.expectedVersion,
          manager,
        );
        await this.withdrawActiveQuote(manager, order, command.requestId);
        const result = await this.orders.markRecovered(
          order,
          command.requestId,
          manager,
        );
        if (result.status !== OrderStatus.DRAFT || result.id !== order.orderId)
          throw new Error('Recovered order changed identity or status');
        await this.idempotency.complete(
          manager,
          record.id,
          order.customerId,
          HttpStatus.OK,
          result,
        );
        return result;
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        ['40001', '40P01'].includes(
          (error.driverError as { code?: string }).code ?? '',
        )
      ) {
        throw new BusinessException(
          'ORDER_RECOVERY_CONFLICT',
          'The order changed concurrently. Retry with the same key.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /**
   * The order row is already locked. At most one ACTIVE quote exists per
   * order. An offer past its own expiry is recorded as EXPIRED; an otherwise
   * valid offer made unbookable by the appointment is SUPERSEDED. Both are
   * terminal and rejected by acceptance.
   */
  private async withdrawActiveQuote(
    manager: EntityManager,
    order: RecoverableQuoteOrderReference,
    requestId: string,
  ): Promise<void> {
    const quotes = manager.getRepository(QuoteEntity);
    const active = await quotes.findOne({
      where: { orderId: order.orderId, status: QuoteStatus.ACTIVE },
      lock: { mode: 'pessimistic_write' },
      select: { id: true, quoteNo: true, expiresAt: true, status: true },
    });
    if (!active) return;
    const [{ asOf }]: { asOf: Date }[] = await manager.query(
      'SELECT clock_timestamp() AS "asOf"',
    );
    const status =
      active.expiresAt.getTime() <= new Date(asOf).getTime()
        ? QuoteStatus.EXPIRED
        : QuoteStatus.SUPERSEDED;
    const updated = await quotes.update(
      { id: active.id, orderId: order.orderId, status: QuoteStatus.ACTIVE },
      { status },
    );
    if (updated.affected !== 1) {
      throw new BusinessException(
        'QUOTE_STATE_CONFLICT',
        'The quote changed while the order was being recovered',
        HttpStatus.CONFLICT,
      );
    }
    await this.audit.append(manager, {
      ...userAuditContext(
        order.customerId,
        AuditCorrelation.fromTrustedRequestId(requestId),
      ),
      eventCategory: 'BUSINESS',
      action: 'QUOTE_WITHDRAWN_FOR_RESCHEDULING',
      entityType: 'quote',
      entityId: active.id,
      beforeValue: { status: QuoteStatus.ACTIVE },
      afterValue: {
        quoteNo: active.quoteNo,
        status,
        reason: 'APPOINTMENT_EXPIRED',
      },
    });
  }
}
