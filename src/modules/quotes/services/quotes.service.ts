import { isDeepStrictEqual } from 'node:util';
import { FULL_MOVING_QUOTE_ENGINE_VERSION } from '../full-moving-quote-facts.js';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import type { EntityManager, FindOptionsSelect } from 'typeorm';

import {
  AuditCorrelation,
  userAuditContext,
} from '../../../audit/audit-event.js';
import { AuditService } from '../../../audit/audit.service.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { DemoCustomerFlowPolicy } from '../../../demo/demo-customer-flow.policy.js';
import {
  BOX_RENTAL_QUOTE_ENGINE_VERSION,
  BOX_MOVING_QUOTE_ENGINE_VERSION,
  type CustomerQuoteRoutes,
} from '../box-quote-facts.js';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { OrderQuoteReader } from '../../../orders/services/order-quote-reader.js';
import { QuoteLineEntity } from '../entities/quote-line.entity.js';
import { QuoteEntity } from '../entities/quote.entity.js';
import {
  FurnitureQuoteIssuance,
  FURNITURE_QUOTE_ENGINE_VERSION,
  FURNITURE_CONSULTATION_ENGINE_VERSION,
  customerQuoteEngineVersion,
  furnitureRequestHash,
  projectCustomerQuoteOrder,
} from '../furniture-quote-issuance.js';
import type {
  IssueFurnitureQuote,
  CustomerQuoteFacts,
} from '../furniture-quote.contract.js';
import { QuoteStatus, QuoteType } from '../quote.enums.js';
import type { QuoteHistoryQueryDto } from '../dto/quote-history-query.dto.js';
import type { QuoteRejectDto } from '../dto/quote-reject.dto.js';
import { QuoteAllowedAction, QuoteViewDto } from '../dto/quote-view.dto.js';
import type { QuoteLineViewDto } from '../dto/quote-line-view.dto.js';

import { buildCustomerQuoteLines } from '../customer-quote-lines.js';
import { sameFurnitureQuoteLines } from '../furniture-quote-comparison.js';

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
  acceptedAt: true,
  pricingEngineVersion: true,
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
    @Optional() private readonly demo?: DemoCustomerFlowPolicy,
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
    const quotes = await this.dataSource.getRepository(QuoteEntity).find({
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

  /** Booking calls after locking the customer-owned order. */
  async lockFinalForAcceptance(
    manager: EntityManager,
    command: IssueFurnitureQuote,
    order: CustomerQuoteFacts,
    quoteId: string,
    hash: string,
  ): Promise<QuoteEntity> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active transaction is required');
    const quote = await manager.getRepository(QuoteEntity).findOne({
      where: { id: quoteId, orderId: order.orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!quote)
      throw new BusinessException(
        'QUOTE_NOT_FOUND',
        'Quote was not found',
        HttpStatus.NOT_FOUND,
      );
    if (
      quote.quoteType !== QuoteType.FINAL ||
      quote.status !== QuoteStatus.ACTIVE
    ) {
      throw new BusinessException(
        'QUOTE_NOT_ACCEPTABLE',
        'Only an active final quote may be accepted',
        HttpStatus.CONFLICT,
      );
    }
    const asOf = await this.databaseNow(manager);
    if (quote.expiresAt <= asOf)
      throw new BusinessException(
        'QUOTE_EXPIRED',
        'The quote has expired',
        HttpStatus.CONFLICT,
      );
    if (
      quote.baseOrderVersion !== order.version ||
      quote.serviceId !== order.serviceId ||
      quote.packageId !==
        (order.serviceSlug === 'full-moving' ? order.package.id : null)
    ) {
      throw new BusinessException(
        'ORDER_VERSION_CONFLICT',
        'The order changed after this quote was issued',
        HttpStatus.CONFLICT,
      );
    }
    const currentHash = furnitureRequestHash(
      projectCustomerQuoteOrder(order, command),
    );
    if (quote.requestHash.trim() !== hash || currentHash !== hash) {
      throw new BusinessException(
        'QUOTE_REQUEST_CHANGED',
        'The quoted request changed. Request a new quote.',
        HttpStatus.CONFLICT,
      );
    }
    return quote;
  }

  /** Reuse the exact issuance pricing/tax pipeline; do not silently accept changed terms. */
  async verifyAcceptancePrice(
    manager: EntityManager,
    command: IssueFurnitureQuote,
    order: CustomerQuoteFacts,
    quote: QuoteEntity,
    route: CustomerQuoteRoutes,
  ): Promise<void> {
    const asOf = await this.databaseNow(manager);
    const { priced, targets, tax, storage } =
      await this.issuance.calculateOffer(
        projectCustomerQuoteOrder(order, command),
        route,
        asOf,
        manager,
      );
    const current = buildCustomerQuoteLines(
      quote.id,
      priced,
      targets,
      tax,
      storage,
    );
    const saved = await manager.getRepository(QuoteLineEntity).find({
      where: { quoteId: quote.id },
      order: { lineNo: 'ASC' },
    });
    if (
      quote.pricingEngineVersion !== customerQuoteEngineVersion(order) ||
      quote.currencyCode.trim() !== 'SYP' ||
      quote.subtotal !== current.subtotal ||
      quote.taxTotal !== current.taxTotal ||
      quote.serviceTotal !== current.serviceTotal ||
      quote.grandTotal !== current.grandTotal ||
      quote.surchargeTotal !== '0.0000' ||
      quote.discountTotal !== '0.0000' ||
      quote.depositTotal !== current.depositTotal ||
      !isDeepStrictEqual(
        quote.componentsSnapshot?.storage_terms,
        storage?.terms,
      ) ||
      (order.serviceSlug === 'full-moving' &&
        (priced.serviceSlug !== 'full-moving' ||
          !isDeepStrictEqual(quote.packageSnapshot, {
            schema_version: 1,
            ...order.package,
          }) ||
          !isDeepStrictEqual(
            quote.componentsSnapshot?.package_components,
            priced.breakdown.components,
          ) ||
          !isDeepStrictEqual(
            quote.componentsSnapshot?.selections,
            order.selectedComponents,
          ))) ||
      !sameFurnitureQuoteLines(saved, current.lines)
    ) {
      throw new BusinessException(
        'QUOTE_PRICE_CHANGED',
        'The price changed. Request a new quote before accepting.',
        HttpStatus.CONFLICT,
      );
    }
  }

  /** Internal immutable agreement snapshot; no fake warehouse/team identifiers. */
  async markAccepted(
    manager: EntityManager,
    quote: QuoteEntity,
    customerId: string,
    requestId: string,
    resourceConfirmation: 'DEVELOPMENT_SIMULATED',
  ) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active transaction is required');
    const acceptedAt = await this.databaseNow(manager);
    if (quote.expiresAt <= acceptedAt) {
      throw new BusinessException(
        'QUOTE_EXPIRED',
        'The quote has expired',
        HttpStatus.CONFLICT,
      );
    }
    const agreementSummary = {
      quoteNo: quote.quoteNo,
      acceptedAt: acceptedAt.toISOString(),
      currencyCode: quote.currencyCode.trim(),
      subtotal: quote.subtotal,
      surchargeTotal: quote.surchargeTotal,
      discountTotal: quote.discountTotal,
      taxTotal: quote.taxTotal,
      serviceTotal: quote.serviceTotal,
      depositTotal: quote.depositTotal,
      grandTotal: quote.grandTotal,
    };
    const updated = await manager.getRepository(QuoteEntity).update(
      {
        id: quote.id,
        orderId: quote.orderId,
        status: QuoteStatus.ACTIVE,
        quoteType: QuoteType.FINAL,
      },
      {
        status: QuoteStatus.ACCEPTED,
        acceptedAt,
        acceptedBy: customerId,
        acceptanceSnapshot: {
          schema_version: 1,
          request_hash: quote.requestHash.trim(),
          accepted_order_version: quote.baseOrderVersion,
          consent: true,
          resource_confirmation: resourceConfirmation,
          agreement_summary: agreementSummary,
        },
      },
    );
    if (updated.affected !== 1)
      throw new BusinessException(
        'QUOTE_STATE_CONFLICT',
        'Quote changed during acceptance',
        HttpStatus.CONFLICT,
      );
    await this.audit.append(manager, {
      ...userAuditContext(
        customerId,
        AuditCorrelation.fromTrustedRequestId(requestId),
      ),
      eventCategory: 'BUSINESS',
      action: 'QUOTE_ACCEPTED',
      entityType: 'quote',
      entityId: quote.id,
      beforeValue: { status: QuoteStatus.ACTIVE },
      afterValue: {
        status: QuoteStatus.ACCEPTED,
        quoteNo: quote.quoteNo,
        resourceConfirmation,
      },
    });
    return { acceptedAt, agreementSummary };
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
    return this.toView(quote, lines, asOf ?? (await this.databaseNow(manager)));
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
      // Project only commercial agreement fields; never expose the internal snapshot.
      agreementSummary:
        status === QuoteStatus.ACCEPTED && quote.acceptedAt
          ? {
              quoteNo: quote.quoteNo,
              acceptedAt: quote.acceptedAt.toISOString(),
              currencyCode: quote.currencyCode.trim(),
              subtotal: quote.subtotal,
              surchargeTotal: quote.surchargeTotal,
              discountTotal: quote.discountTotal,
              taxTotal: quote.taxTotal,
              serviceTotal: quote.serviceTotal,
              depositTotal: quote.depositTotal,
              grandTotal: quote.grandTotal,
            }
          : null,
      allowedActions:
        status !== QuoteStatus.ACTIVE
          ? []
          : [
              ...(quote.quoteType === QuoteType.FINAL &&
              [
                FURNITURE_QUOTE_ENGINE_VERSION,
                FURNITURE_CONSULTATION_ENGINE_VERSION,
                BOX_RENTAL_QUOTE_ENGINE_VERSION,
                BOX_MOVING_QUOTE_ENGINE_VERSION,
                FULL_MOVING_QUOTE_ENGINE_VERSION,
              ].includes(quote.pricingEngineVersion) &&
              this.demo?.isEnabled() === true
                ? [QuoteAllowedAction.ACCEPT]
                : []),
              QuoteAllowedAction.REJECT,
            ],
    };
  }
}
