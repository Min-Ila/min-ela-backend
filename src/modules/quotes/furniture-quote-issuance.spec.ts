import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AuditService } from '../../audit/audit.service.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ElevatorType } from '../../geography/constants/address.enums.js';
import type { RoutingService } from '../../geography/services/routing.service.js';
import {
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from '../../idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import type { FurnitureQuoteOrderFacts } from '../../orders/services/order-quote-reader.types.js';
import type { OrdersService } from '../../orders/services/orders.service.js';
import type { PricingService } from '../pricing/pricing.service.js';
import type {
  QuoteIssuancePolicy,
  QuoteOrderSource,
} from './furniture-quote.contract.js';
import { FurnitureQuoteIssuance } from './furniture-quote-issuance.js';

const customerId = '00000000-0000-4000-8000-000000000001';
const orderId = '00000000-0000-4000-8000-000000000002';
const requestId = '00000000-0000-4000-8000-000000000003';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const command = {
  identity,
  orderId,
  expectedVersion: 5,
  requestId,
  idempotencyKey: 'same-key',
};
const facts: FurnitureQuoteOrderFacts = {
  orderId,
  customerId,
  version: 5,
  serviceId: 3,
  serviceSlug: 'furniture-moving',
  submissionReady: true,
  tripFlow: 'SINGLE_TRIP',
  hasAdditionalServices: false,
  origin: {
    stopId: '00000000-0000-4000-8000-000000000004',
    latitude: 33.5,
    longitude: 36.3,
    floorNo: 1,
    elevatorType: ElevatorType.NONE,
  },
  destination: {
    stopId: '00000000-0000-4000-8000-000000000005',
    latitude: 33.6,
    longitude: 36.3,
    floorNo: 2,
    elevatorType: ElevatorType.PASSENGER,
  },
  movingWindow: {
    startAt: '2098-12-01T10:00:00.000Z',
    endAt: '2098-12-01T12:00:00.000Z',
  },
};

function setup(replay: boolean = false) {
  const manager = {
    queryRunner: { isTransactionActive: true },
  } as EntityManager;
  const dataSource = {
    transaction: vi.fn(
      async (
        first: string | ((manager: EntityManager) => Promise<unknown>),
        second?: (manager: EntityManager) => Promise<unknown>,
      ) => {
        const work = typeof first === 'function' ? first : second;
        if (!work) throw new Error('Missing transaction callback');
        return work(manager);
      },
    ),
  };
  const orders = {
    getOwnedQuoteOrderReference: vi
      .fn()
      .mockResolvedValue({ orderId, customerId }),
    getFurnitureMovingQuoteOrderFacts: vi.fn().mockResolvedValue(facts),
  };
  // Compile-time compatibility and runtime use of the actual Orders provider.
  const source: QuoteOrderSource = new OrderQuoteReader(
    orders as unknown as OrdersService,
    dataSource as unknown as DataSource,
  );
  const idempotency = new IdempotencyService();
  const responseBody = { quoteId: 'previously-issued-quote', orderId };
  const begin = vi
    .spyOn(idempotency, 'begin')
    .mockImplementation(async (_manager, request) =>
      Object.assign(new IdempotencyKeyEntity(), {
        requestHash: request.requestHash,
        status: replay
          ? IdempotencyStatus.COMPLETED
          : IdempotencyStatus.IN_PROGRESS,
        userId: replay ? customerId : null,
        responseStatus: replay ? 201 : null,
        responseBody: replay ? responseBody : null,
      }),
    );
  const routing = {
    getRoute: vi.fn().mockRejectedValue(new Error('route unavailable')),
  };
  const pricing = { calculate: vi.fn() };
  const policy = { resolve: vi.fn() } satisfies QuoteIssuancePolicy;
  const service = new FurnitureQuoteIssuance(
    dataSource as unknown as DataSource,
    source,
    routing as unknown as RoutingService,
    pricing as unknown as PricingService,
    policy,
    new AuditService(),
    idempotency,
  );
  return {
    service,
    orders,
    begin,
    routing,
    pricing,
    policy,
    responseBody,
    dataSource,
    manager,
  };
}

describe('Furniture quote issuance — Orders reader integration', () => {
  it('replays an authorized result without requiring an issuable draft or routing', async () => {
    const ctx = setup(true);
    ctx.orders.getFurnitureMovingQuoteOrderFacts.mockRejectedValue(
      new Error('order already progressed'),
    );
    expect(await ctx.service.issue(command)).toEqual(ctx.responseBody);
    expect(ctx.orders.getOwnedQuoteOrderReference).toHaveBeenCalledWith(
      identity,
      orderId,
    );
    expect(ctx.begin).toHaveBeenCalledTimes(1);
    expect(ctx.orders.getFurnitureMovingQuoteOrderFacts).not.toHaveBeenCalled();
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('revalidates the expected version and reads the exact trusted stop facts for a new attempt', async () => {
    const ctx = setup();
    await expect(ctx.service.issue(command)).rejects.toThrow(
      'route unavailable',
    );
    expect(ctx.orders.getFurnitureMovingQuoteOrderFacts).toHaveBeenCalledWith(
      identity,
      orderId,
      command.expectedVersion,
      ctx.manager,
    );
    expect(ctx.routing.getRoute).toHaveBeenCalledWith(
      facts.origin,
      facts.destination,
    );
    expect(ctx.pricing.calculate).not.toHaveBeenCalled();
  });

  it('blocks stale order facts before routing', async () => {
    const ctx = setup();
    ctx.orders.getFurnitureMovingQuoteOrderFacts.mockResolvedValue({
      ...facts,
      version: 6,
    });
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('blocks changed ownership between authorization and the initial facts read', async () => {
    const ctx = setup();
    ctx.orders.getFurnitureMovingQuoteOrderFacts.mockResolvedValue({
      ...facts,
      customerId: requestId,
    });
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'QUOTE_ORDER_INVALID',
    });
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('does not even look up a replay when ownership is denied', async () => {
    const ctx = setup(true);
    ctx.orders.getOwnedQuoteOrderReference.mockRejectedValue(
      new BusinessException('ORDER_NOT_FOUND', 'Order was not found', 404),
    );
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    expect(ctx.begin).not.toHaveBeenCalled();
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });
});
