import { HttpStatus } from '@nestjs/common';
import type { DemoCustomerFlowPolicy } from '../../../demo/demo-customer-flow.policy.js';
import type { DataSource } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { PermissionRegistry as P } from '../../../permissions/permission-registry.js';
import { OrderStatus } from '../../../orders/enums/order-status.enum.js';
import { QuoteLineEntity } from '../entities/quote-line.entity.js';
import { QuoteEntity } from '../entities/quote.entity.js';
import {
  QuoteStatus,
  QuoteType,
  QuoteLineType,
  QuoteLineSource,
} from '../quote.enums.js';
import {
  FurnitureQuoteIssuance,
  FURNITURE_QUOTE_ENGINE_VERSION,
} from '../furniture-quote-issuance.js';
import { AuditService } from '../../../audit/audit.service.js';
import { OrderQuoteReader } from '../../../orders/services/order-quote-reader.js';
import { QuotesService } from './quotes.service.js';

const ORDER = '00000000-0000-4000-8000-000000000002';
const QUOTE = '00000000-0000-4000-8000-000000000003';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const REQUEST = '00000000-0000-4000-8000-000000000099';
const AS_OF = new Date('2026-12-05T00:00:00.000Z');
const EXPIRY = new Date('2027-01-01T00:00:00.000Z');
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};

function quote(overrides: Partial<QuoteEntity> = {}): QuoteEntity {
  return {
    id: QUOTE,
    orderId: ORDER,
    quoteNo: 1,
    serviceId: 3,
    packageId: null,
    baseOrderVersion: 6,
    quoteType: QuoteType.FINAL,
    status: QuoteStatus.ACTIVE,
    requestSnapshot: { secret: 'must not escape' },
    requestHash: 'a'.repeat(64),
    packageSnapshot: null,
    componentsSnapshot: { secret: 'must not escape' },
    pricingEngineVersion: 'internal-engine',
    currencyCode: 'SYP',
    subtotal: '10.0000',
    surchargeTotal: '0.0000',
    discountTotal: '0.0000',
    taxTotal: '0.0000',
    serviceTotal: '10.0000',
    depositTotal: '0.0000',
    grandTotal: '10.0000',
    expiresAt: EXPIRY,
    acceptedAt: null,
    acceptedBy: null,
    acceptanceSnapshot: { secret: 'must not escape' },
    createdAt: AS_OF,
    updatedAt: AS_OF,
    ...overrides,
  } as QuoteEntity;
}

function line(overrides: Partial<QuoteLineEntity> = {}): QuoteLineEntity {
  return {
    id: '00000000-0000-4000-8000-000000000004',
    quoteId: QUOTE,
    lineNo: 1,
    lineType: QuoteLineType.BASE,
    sourceType: QuoteLineSource.RATE,
    rateType: 'FURNITURE_TRIP_BASE',
    priceRateId: '00000000-0000-4000-8000-000000000005',
    taxRateId: null,
    targetLineId: null,
    descriptionSnapshot: 'Furniture Moving trip base',
    pricingUnit: 'PER_TRIP',
    quantity: '1.0000',
    unitPrice: '10.0000',
    lineTotal: '10.0000',
    calculationSnapshot: { secret: 'must not escape' },
    ...overrides,
  } as QuoteLineEntity;
}

function setup(demoEnabled = false) {
  const quotes = {
    find: vi.fn().mockResolvedValue([quote()]),
    findOne: vi.fn().mockResolvedValue(quote()),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const lines = {
    find: vi.fn().mockResolvedValue([line()]),
  };
  const manager = {
    queryRunner: { isTransactionActive: true },
    query: vi.fn().mockResolvedValue([{ asOf: AS_OF }]),
    getRepository: vi.fn((entity: unknown) => {
      if (entity === QuoteEntity) return quotes;
      if (entity === QuoteLineEntity) return lines;
      throw new Error('Unexpected repository');
    }),
  };
  const dataSource = {
    manager,
    getRepository: vi.fn((entity: unknown) => {
      if (entity === QuoteEntity) return quotes;
      if (entity === QuoteLineEntity) return lines;
      throw new Error('Unexpected repository');
    }),
    transaction: vi.fn(
      async (work: (transaction: typeof manager) => Promise<unknown>) =>
        work(manager),
    ),
  };
  const orders = {
    readOwnedForPermission: vi.fn().mockResolvedValue({
      orderId: ORDER,
      customerId: CUSTOMER,
    }),
    lockForReject: vi.fn().mockResolvedValue({
      orderId: ORDER,
      customerId: CUSTOMER,
      version: 6,
      status: OrderStatus.AWAITING_APPROVAL,
    }),
  };
  const issuance = {
    issue: vi.fn().mockResolvedValue({ quoteId: QUOTE, orderId: ORDER }),
  };
  const audit = { append: vi.fn().mockResolvedValue(undefined) };
  const service = new QuotesService(
    dataSource as unknown as DataSource,
    issuance as unknown as FurnitureQuoteIssuance,
    orders as unknown as OrderQuoteReader,
    audit as unknown as AuditService,
    { isEnabled: () => demoEnabled } as unknown as DemoCustomerFlowPolicy,
  );
  return {
    service,
    dataSource,
    manager,
    quotes,
    lines,
    orders,
    issuance,
    audit,
  };
}

describe('QuotesService customer API', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  it('lists only quotes after verifying ownership and returns safe line projections', async () => {
    const result = await ctx.service.list(identity, ORDER, {
      page: 2,
      limit: 10,
    });

    expect(ctx.orders.readOwnedForPermission).toHaveBeenCalledWith(
      ORDER,
      identity,
      P.QUOTES_READ.code,
    );
    expect(
      ctx.orders.readOwnedForPermission.mock.invocationCallOrder[0],
    ).toBeLessThan(ctx.quotes.find.mock.invocationCallOrder[0]!);
    expect(ctx.quotes.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderId: ORDER },
        skip: 10,
        take: 10,
        order: { quoteNo: 'DESC' },
      }),
    );
    expect(result[0]).toMatchObject({
      id: QUOTE,
      status: QuoteStatus.ACTIVE,
      currencyCode: 'SYP',
      grandTotal: '10.0000',
      allowedActions: ['REJECT'],
      agreementSummary: null,
      lines: [
        {
          description: 'Furniture Moving trip base',
          lineTotal: '10.0000',
        },
      ],
    });
    expect(result[0]).not.toHaveProperty('requestSnapshot');
    expect(result[0].lines[0]).not.toHaveProperty('calculationSnapshot');
    expect(result[0].lines[0]).not.toHaveProperty('priceRateId');
  });

  it('advertises ACCEPT only for supported active final quotes with booking enabled', async () => {
    const enabled = setup(true);
    enabled.quotes.findOne.mockResolvedValue(
      quote({ pricingEngineVersion: FURNITURE_QUOTE_ENGINE_VERSION }),
    );
    await expect(
      enabled.service.get(identity, ORDER, QUOTE),
    ).resolves.toMatchObject({ allowedActions: ['ACCEPT', 'REJECT'] });
    enabled.quotes.findOne.mockResolvedValue(
      quote({
        quoteType: QuoteType.ESTIMATE,
        pricingEngineVersion: FURNITURE_QUOTE_ENGINE_VERSION,
      }),
    );
    await expect(
      enabled.service.get(identity, ORDER, QUOTE),
    ).resolves.toMatchObject({ allowedActions: ['REJECT'] });
    ctx.quotes.findOne.mockResolvedValue(
      quote({ pricingEngineVersion: FURNITURE_QUOTE_ENGINE_VERSION }),
    );
    await expect(
      ctx.service.get(identity, ORDER, QUOTE),
    ).resolves.toMatchObject({ allowedActions: ['REJECT'] });
  });

  it('returns only safe agreement terms for an accepted quote', async () => {
    const enabled = setup(true);
    enabled.quotes.findOne.mockResolvedValue(
      quote({
        status: QuoteStatus.ACCEPTED,
        acceptedAt: AS_OF,
        acceptanceSnapshot: { resource_confirmation: 'DEVELOPMENT_SIMULATED' },
      }),
    );
    const accepted = await enabled.service.get(identity, ORDER, QUOTE);
    expect(accepted).toMatchObject({
      status: QuoteStatus.ACCEPTED,
      allowedActions: [],
      agreementSummary: {
        acceptedAt: AS_OF.toISOString(),
        grandTotal: '10.0000',
      },
    });
    expect(accepted).not.toHaveProperty('acceptanceSnapshot');
    expect(accepted.agreementSummary).not.toHaveProperty(
      'resource_confirmation',
    );
  });

  it('projects an active quote as EXPIRED after its expiry without mutating storage', async () => {
    ctx.quotes.find.mockResolvedValue([
      quote({ expiresAt: new Date('2026-12-04T00:00:00.000Z') }),
    ]);

    const result = await ctx.service.list(identity, ORDER, {
      page: 1,
      limit: 20,
    });

    expect(result[0].status).toBe(QuoteStatus.EXPIRED);
    expect(result[0].allowedActions).toEqual([]);
    expect(ctx.quotes.update).not.toHaveBeenCalled();
  });

  it('scopes a quote detail to the supplied order and owner', async () => {
    const result = await ctx.service.get(identity, ORDER, QUOTE);

    expect(ctx.orders.readOwnedForPermission).toHaveBeenCalledWith(
      ORDER,
      identity,
      P.QUOTES_READ.code,
    );
    expect(ctx.quotes.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: QUOTE, orderId: ORDER } }),
    );
    expect(result.id).toBe(QUOTE);
  });

  it('does not disclose a quote that is absent or belongs to another order', async () => {
    ctx.quotes.findOne.mockResolvedValue(null as unknown as QuoteEntity);

    await expect(ctx.service.get(identity, ORDER, QUOTE)).rejects.toMatchObject(
      {
        code: 'QUOTE_NOT_FOUND',
      },
    );
  });

  it('issues through the existing transactional service then returns the public QuoteView', async () => {
    const result = await ctx.service.issue({
      identity,
      orderId: ORDER,
      expectedVersion: 5,
      requestId: REQUEST,
      idempotencyKey: 'same-request',
    });

    expect(ctx.issuance.issue).toHaveBeenCalledWith({
      identity,
      orderId: ORDER,
      expectedVersion: 5,
      requestId: REQUEST,
      idempotencyKey: 'same-request',
    });
    expect(result.id).toBe(QUOTE);
    expect(result.lines).toHaveLength(1);
  });

  it('rejects the active quote atomically without changing the order version', async () => {
    const result = await ctx.service.reject(
      identity,
      ORDER,
      QUOTE,
      { expectedVersion: 6, reason: 'Please revise the amount.' },
      REQUEST,
    );

    expect(ctx.orders.lockForReject).toHaveBeenCalledWith(
      ORDER,
      identity,
      6,
      ctx.manager,
    );
    expect(ctx.orders.lockForReject.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.quotes.findOne.mock.invocationCallOrder[0]!,
    );
    expect(ctx.quotes.update).toHaveBeenCalledWith(
      { id: QUOTE, orderId: ORDER, status: QuoteStatus.ACTIVE },
      { status: QuoteStatus.REJECTED },
    );
    expect(ctx.audit.append).toHaveBeenCalledWith(
      ctx.manager,
      expect.objectContaining({
        principal: { type: 'USER', actorId: CUSTOMER },
        eventCategory: 'BUSINESS',
        action: 'QUOTE_REJECTED',
        entityType: 'quote',
        entityId: QUOTE,
        afterValue: {
          quoteNo: 1,
          status: QuoteStatus.REJECTED,
          reason: 'Please revise the amount.',
        },
      }),
    );
    expect(result.status).toBe(QuoteStatus.REJECTED);
  });

  it('does not reject an expired quote', async () => {
    ctx.quotes.findOne.mockResolvedValue(
      quote({ expiresAt: new Date('2026-12-04T00:00:00.000Z') }),
    );

    await expect(
      ctx.service.reject(
        identity,
        ORDER,
        QUOTE,
        { expectedVersion: 6 },
        REQUEST,
      ),
    ).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
    expect(ctx.quotes.update).not.toHaveBeenCalled();
    expect(ctx.audit.append).not.toHaveBeenCalled();
  });

  it('returns an already rejected quote without writing a second audit event', async () => {
    ctx.quotes.findOne.mockResolvedValue(
      quote({ status: QuoteStatus.REJECTED }),
    );

    const result = await ctx.service.reject(
      identity,
      ORDER,
      QUOTE,
      { expectedVersion: 6 },
      REQUEST,
    );

    expect(result.status).toBe(QuoteStatus.REJECTED);
    expect(ctx.quotes.update).not.toHaveBeenCalled();
    expect(ctx.audit.append).not.toHaveBeenCalled();
  });

  it('does not reject a quote after the order lock reports a stale version', async () => {
    const stale = new BusinessException(
      'ORDER_VERSION_CONFLICT',
      'The order changed',
      HttpStatus.CONFLICT,
    );
    ctx.orders.lockForReject.mockRejectedValue(stale);

    await expect(
      ctx.service.reject(
        identity,
        ORDER,
        QUOTE,
        { expectedVersion: 5 },
        REQUEST,
      ),
    ).rejects.toBe(stale);
    expect(ctx.quotes.findOne).not.toHaveBeenCalled();
    expect(ctx.quotes.update).not.toHaveBeenCalled();
  });
});
