import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { EntityManager, FindOptionsSelect } from 'typeorm';

import {
  AuditCorrelation,
  userAuditContext,
} from '../../../audit/audit-event.js';
import { AuditService } from '../../../audit/audit.service.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { OrderQuoteReader } from '../../../orders/services/order-quote-reader.js';
import { QuoteLineEntity } from '../entities/quote-line.entity.js';
import { QuoteEntity } from '../entities/quote.entity.js';
import { FurnitureQuoteIssuance } from '../furniture-quote-issuance.js';
import type { IssueFurnitureQuote } from '../furniture-quote.contract.js';
import { QuoteStatus } from '../quote.enums.js';
import type { QuoteHistoryQueryDto } from '../dto/quote-history-query.dto.js';
import type { QuoteRejectDto } from '../dto/quote-reject.dto.js';
import { QuoteAllowedAction, QuoteViewDto } from '../dto/quote-view.dto.js';
import type { QuoteLineViewDto } from '../dto/quote-line-view.dto.js';

const quoteViewSelect = {
  id: true,
  orderId: true,
  quoteNo: true,
  quoteType: true,
  status: true,
  baseOrderVersion: true,
  requestHash: true,
  expiresAt: true,
  currencyCode: true,
  subtotal: true,
  surchargeTotal: true,
  discountTotal: true,
  taxTotal: true,
  serviceTotal: true,
  depositTotal: true,
  grandTotal: true,
} satisfies FindOptionsSelect<QuoteEntity>;

const quoteLineViewSelect = {
  id: true,
  quoteId: true,
  lineNo: true,
  lineType: true,
  descriptionSnapshot: true,
  pricingUnit: true,
  quantity: true,
  unitPrice: true,
  lineTotal: true,
} satisfies FindOptionsSelect<QuoteLineEntity>;

@Injectable()
export class QuotesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly issuance: FurnitureQuoteIssuance,
    private readonly orders: OrderQuoteReader,
    private readonly audit: AuditService,
  ) {}

  /** CUS-016. The issuance service owns calculation, persistence and idempotency. */
  async issue(command: IssueFurnitureQuote): Promise<QuoteViewDto> {
    const issued = await this.issuance.issue(command);
    return this.readQuoteView(
      this.dataSource.manager,
      issued.orderId,
      issued.quoteId,
    );
  }

  /** CUS-017. The approved contract returns a QuoteView[] rather than a page envelope. */
  async list(
    identity: JwtIdentity,
    orderId: string,
    query: QuoteHistoryQueryDto,
  ): Promise<QuoteViewDto[]> {
    const owned = await this.orders.readOwnedForPermission(
      orderId,
      identity,
      P.QUOTES_READ.code,
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const quotes = await this.dataSource
      .getRepository(QuoteEntity)
      .find({
        where: { orderId: owned.orderId },
        order: { quoteNo: 'DESC' },
        skip: (page - 1) * limit,
        take: limit,
        select: quoteViewSelect,
      });

    if (quotes.length === 0) return [];

    const asOf = await this.databaseNow(this.dataSource.manager);
    const lines = await this.dataSource.getRepository(QuoteLineEntity).find({
      where: { quoteId: In(quotes.map(({ id }) => id)) },
      order: { quoteId: 'ASC', lineNo: 'ASC' },
      select: quoteLineViewSelect,
    });
    const linesByQuote = new Map<string, QuoteLineEntity[]>();
    for (const line of lines) {
      const current = linesByQuote.get(line.quoteId) ?? [];
      current.push(line);
      linesByQuote.set(line.quoteId, current);
    }

    return quotes.map((quote) =>
      this.toView(quote, linesByQuote.get(quote.id) ?? [], asOf),
    );
  }

  /** CUS-018. Both the parent order and quote ID are checked before projection. */
  async get(
    identity: JwtIdentity,
    orderId: string,
    quoteId: string,
  ): Promise<QuoteViewDto> {
    const owned = await this.orders.readOwnedForPermission(
      orderId,
      identity,
      P.QUOTES_READ.code,
    );
    return this.readQuoteView(this.dataSource.manager, owned.orderId, quoteId);
  }

  /**
   * CUS-020. Lock order before quote, change only quote status, and audit the
   * customer's reason. Rejecting a quote does not cancel or mutate the order.
   */
  async reject(
    identity: JwtIdentity,
    orderId: string,
    quoteId: string,
    input: QuoteRejectDto,
    requestId: string,
  ): Promise<QuoteViewDto> {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.orders.lockForReject(
        orderId,
        identity,
        input.expectedVersion,
        manager,
      );
      const quotes = manager.getRepository(QuoteEntity);
      const quote = await quotes.findOne({
        where: { id: quoteId, orderId: order.orderId },
        lock: { mode: 'pessimistic_write' },
        select: quoteViewSelect,
      });
      if (!quote) {
        throw new BusinessException(
          'QUOTE_NOT_FOUND',
          'Quote was not found',
          HttpStatus.NOT_FOUND,
        );
      }
      if (quote.baseOrderVersion !== order.version) {
        throw new BusinessException(
          'ORDER_VERSION_CONFLICT',
          'The order changed after this quote was issued',
          HttpStatus.CONFLICT,
        );
      }

      const asOf = await this.databaseNow(manager);
      if (quote.status === QuoteStatus.REJECTED) {
        return this.readQuoteView(manager, order.orderId, quoteId, asOf, quote);
      }
      if (quote.status !== QuoteStatus.ACTIVE) {
        throw new BusinessException(
          'QUOTE_NOT_ACTIVE',
          'Only the current active quote can be rejected',
          HttpStatus.CONFLICT,
        );
      }
      if (quote.expiresAt.getTime() <= asOf.getTime()) {
        throw new BusinessException(
          'QUOTE_EXPIRED',
          'The quote has expired and can no longer be rejected',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await quotes.update(
        { id: quoteId, orderId: order.orderId, status: QuoteStatus.ACTIVE },
        { status: QuoteStatus.REJECTED },
      );
      if (updated.affected !== 1) {
        throw new BusinessException(
          'QUOTE_STATE_CONFLICT',
          'The quote changed while it was being rejected',
          HttpStatus.CONFLICT,
        );
      }

      quote.status = QuoteStatus.REJECTED;
      await this.audit.append(manager, {
        ...userAuditContext(
          order.customerId,
          AuditCorrelation.fromTrustedRequestId(requestId),
        ),
        eventCategory: 'BUSINESS',
        action: 'QUOTE_REJECTED',
        entityType: 'quote',
        entityId: quote.id,
        afterValue: {
          quoteNo: quote.quoteNo,
          status: QuoteStatus.REJECTED,
          reason: input.reason ?? null,
        },
      });

      return this.readQuoteView(manager, order.orderId, quoteId, asOf, quote);
    });
  }

  private async readQuoteView(
    manager: EntityManager,
    orderId: string,
    quoteId: string,
    asOf?: Date,
    knownQuote?: QuoteEntity,
  ): Promise<QuoteViewDto> {
    const quote =
      knownQuote ??
      (await manager.getRepository(QuoteEntity).findOne({
        where: { id: quoteId, orderId },
        select: quoteViewSelect,
      }));
    if (!quote) {
      throw new BusinessException(
        'QUOTE_NOT_FOUND',
        'Quote was not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const lines = await manager.getRepository(QuoteLineEntity).find({
      where: { quoteId: quote.id },
      order: { lineNo: 'ASC' },
      select: quoteLineViewSelect,
    });
    return this.toView(
      quote,
      lines,
      asOf ?? (await this.databaseNow(manager)),
    );
  }

  private async databaseNow(manager: EntityManager): Promise<Date> {
    const rows: unknown = await manager.query(
      'SELECT clock_timestamp() AS "asOf"',
    );
    const value =
      Array.isArray(rows) &&
      rows[0] !== null &&
      typeof rows[0] === 'object' &&
      'asOf' in rows[0]
        ? (rows[0] as { asOf: unknown }).asOf
        : undefined;
    const asOf = value instanceof Date ? value : new Date(String(value));
    if (!Number.isFinite(asOf.getTime())) {
      throw new Error('Database returned an invalid quote read timestamp');
    }
    return asOf;
  }

  private toView(
    quote: QuoteEntity,
    lines: readonly QuoteLineEntity[],
    asOf: Date,
  ): QuoteViewDto {
    const expired =
      quote.status === QuoteStatus.ACTIVE &&
      quote.expiresAt.getTime() <= asOf.getTime();
    const status = expired ? QuoteStatus.EXPIRED : quote.status;
    const lineViews: QuoteLineViewDto[] = lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      lineType: line.lineType,
      description: line.descriptionSnapshot,
      ...(line.pricingUnit === null ? {} : { pricingUnit: line.pricingUnit }),
      ...(line.quantity === null ? {} : { quantity: line.quantity }),
      ...(line.unitPrice === null ? {} : { unitPrice: line.unitPrice }),
      lineTotal: line.lineTotal,
    }));

    return {
      id: quote.id,
      orderId: quote.orderId,
      quoteNo: quote.quoteNo,
      quoteType: quote.quoteType,
      status,
      baseOrderVersion: quote.baseOrderVersion,
      requestHash: quote.requestHash.trim(),
      expiresAt: quote.expiresAt.toISOString(),
      currencyCode: quote.currencyCode.trim(),
      subtotal: quote.subtotal,
      surchargeTotal: quote.surchargeTotal,
      discountTotal: quote.discountTotal,
      taxTotal: quote.taxTotal,
      serviceTotal: quote.serviceTotal,
      depositTotal: quote.depositTotal,
      grandTotal: quote.grandTotal,
      lines: lineViews,
      // Acceptance snapshot has no approved public projection yet. Never return it raw.
      agreementSummary: null,
      allowedActions:
        status === QuoteStatus.ACTIVE ? [QuoteAllowedAction.REJECT] : [],
    };
  }
}
