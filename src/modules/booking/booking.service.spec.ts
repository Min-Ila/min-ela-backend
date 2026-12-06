import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { DataSource, EntityManager } from 'typeorm';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { RoutingService } from '../../geography/services/routing.service.js';
import {
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from '../../idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import type { OrdersService } from '../../orders/services/orders.service.js';
import type { QuotesService } from '../quotes/services/quotes.service.js';
import { BookingService } from './booking.service.js';
import { DemoBookingResources } from './demo-booking-resources.js';
import { QuoteAcceptDto } from './quote-accept.dto.js';

const ORDER = '00000000-0000-4000-8000-000000000001';
const CUSTOMER = '00000000-0000-4000-8000-000000000002';
const QUOTE = '00000000-0000-4000-8000-000000000003';
const REQUEST = '00000000-0000-4000-8000-000000000004';
const identity: JwtIdentity = {
  auth0Id: 'auth0|owner',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const input = {
  identity,
  orderId: ORDER,
  quoteId: QUOTE,
  expectedVersion: 5,
  requestHash: 'c'.repeat(64),
  consent: true as const,
  idempotencyKey: 'accept-request',
  requestId: REQUEST,
};
const window = {
  startAt: '2098-12-10T10:00:00Z',
  endAt: '2098-12-10T12:00:00Z',
};

function setup() {
  const manager = {} as EntityManager;
  let inTransaction = false;
  const dataSource = {
    transaction: vi.fn(
      async (
        first: string | ((manager: EntityManager) => Promise<unknown>),
        second?: (manager: EntityManager) => Promise<unknown>,
      ) => {
        inTransaction = true;
        try {
          return await (typeof first === 'function' ? first : second!)(manager);
        } finally {
          inTransaction = false;
        }
      },
    ),
  };
  const policy = { assertEnabled: vi.fn() };
  const order = {
    orderId: ORDER,
    customerId: CUSTOMER,
    version: 5,
    status: OrderStatus.AWAITING_APPROVAL,
    serviceSlug: 'furniture-moving',
    origin: { latitude: 33, longitude: 36 },
    destination: { latitude: 34, longitude: 36 },
    movingWindow: window,
  };
  const confirmed = {
    orderId: ORDER,
    orderNumber: 'ORD-000001',
    status: OrderStatus.CONFIRMED,
    version: 6,
    acceptedQuoteId: QUOTE,
  };
  const agreementSummary = { grandTotal: '1000.0000' };
  const orders = {
    getOwnedQuoteOrderReference: vi
      .fn()
      .mockResolvedValue({ orderId: ORDER, customerId: CUSTOMER }),
    getCustomerQuoteOrderFacts: vi.fn().mockResolvedValue(order),
    markQuoteConfirmed: vi.fn().mockResolvedValue(confirmed),
  };
  const quotes = {
    lockFinalForAcceptance: vi.fn().mockResolvedValue({ id: QUOTE }),
    verifyAcceptancePrice: vi.fn().mockResolvedValue(undefined),
    markAccepted: vi.fn().mockResolvedValue({
      acceptedAt: new Date('2026-12-05T00:00:00Z'),
      agreementSummary,
    }),
  };
  const routing = {
    getRoute: vi.fn(async () => {
      expect(inTransaction).toBe(false);
      return { distanceMeters: 1000, durationSeconds: 200 };
    }),
  };
  const resources = new DemoBookingResources(
    policy as unknown as DemoCustomerFlowPolicy,
  );
  const idempotency = new IdempotencyService();
  const begin = vi
    .spyOn(idempotency, 'begin')
    .mockImplementation(async (_manager, req) =>
      Object.assign(new IdempotencyKeyEntity(), {
        id: 'receipt',
        scope: req.scope,
        requestHash: req.requestHash,
        status: IdempotencyStatus.IN_PROGRESS,
        userId: null,
        responseStatus: null,
        responseBody: null,
      }),
    );
  const complete = vi
    .spyOn(idempotency, 'complete')
    .mockResolvedValue(undefined);
  const service = new BookingService(
    dataSource as unknown as DataSource,
    policy as unknown as DemoCustomerFlowPolicy,
    orders as unknown as OrdersService,
    quotes as unknown as QuotesService,
    routing as unknown as RoutingService,
    resources,
    idempotency,
  );
  return {
    service,
    manager,
    dataSource,
    policy,
    orders,
    quotes,
    routing,
    resources,
    begin,
    complete,
    confirmed,
    agreementSummary,
    order,
  };
}

describe('Customer booking command', () => {
  it.each(['box-rental', 'box-rental-moving'] as const)(
    'validates every phase before committing %s',
    async (serviceSlug) => {
      const c = setup();
      const deliveryWindow = {
        startAt: '2098-12-09T10:00:00Z',
        endAt: '2098-12-09T12:00:00Z',
      };
      const returnWindow = {
        startAt: '2098-12-11T10:00:00Z',
        endAt: '2098-12-11T12:00:00Z',
      };
      const order = {
        ...c.order,
        serviceSlug,
        delivery: c.order.origin,
        collection: c.order.destination,
        deliveryWindow,
        returnWindow,
      };
      c.orders.getCustomerQuoteOrderFacts.mockResolvedValue(order);
      const confirm = vi.spyOn(c.resources, 'confirm');
      await expect(c.service.accept(input)).resolves.toMatchObject({
        status: OrderStatus.CONFIRMED,
      });
      expect(c.routing.getRoute).toHaveBeenCalledTimes(
        serviceSlug === 'box-rental' ? 2 : 3,
      );
      expect(confirm.mock.calls.map(([phase]) => phase)).toEqual(
        serviceSlug === 'box-rental'
          ? [deliveryWindow, returnWindow]
          : [deliveryWindow, window, returnWindow],
      );
      const expired = setup();
      expired.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
        ...order,
        returnWindow: {
          startAt: '2020-01-01T10:00:00Z',
          endAt: '2020-01-01T12:00:00Z',
        },
      });
      await expect(expired.service.accept(input)).rejects.toMatchObject({
        code: 'BOOKING_WINDOW_UNAVAILABLE',
      });
      expect(expired.quotes.markAccepted).not.toHaveBeenCalled();
      expect(expired.orders.markQuoteConfirmed).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'validates Full Moving booking windows (boxes=%s)',
    async (withBoxes) => {
      const c = setup();
      const deliveryWindow = {
        startAt: '2098-12-09T10:00:00Z',
        endAt: '2098-12-09T12:00:00Z',
      };
      const returnWindow = {
        startAt: '2098-12-11T10:00:00Z',
        endAt: '2098-12-11T12:00:00Z',
      };
      const order = {
        ...c.order,
        serviceSlug: 'full-moving',
        rental: withBoxes ? { deliveryWindow, returnWindow } : null,
      };
      c.orders.getCustomerQuoteOrderFacts.mockResolvedValue(order);
      const confirm = vi.spyOn(c.resources, 'confirm');
      await expect(c.service.accept(input)).resolves.toMatchObject({
        status: OrderStatus.CONFIRMED,
      });
      expect(c.routing.getRoute).toHaveBeenCalledTimes(1);
      expect(confirm.mock.calls.map(([phase]) => phase)).toEqual(
        withBoxes ? [deliveryWindow, window, returnWindow] : [window],
      );
      if (withBoxes) {
        const expired = setup();
        expired.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
          ...order,
          rental: {
            deliveryWindow,
            returnWindow: {
              startAt: '2020-01-01T10:00:00Z',
              endAt: '2020-01-01T12:00:00Z',
            },
          },
        });
        await expect(expired.service.accept(input)).rejects.toMatchObject({
          code: 'BOOKING_WINDOW_UNAVAILABLE',
        });
        expect(expired.quotes.markAccepted).not.toHaveBeenCalled();
      }
    },
  );

  it('reauthorizes, reprices and commits quote/order/history receipt through the same manager', async () => {
    const c = setup();
    await expect(c.service.accept(input)).resolves.toEqual({
      ...c.confirmed,
      agreementSummary: c.agreementSummary,
    });
    expect(c.orders.getOwnedQuoteOrderReference).toHaveBeenCalledWith(
      identity,
      ORDER,
      'quotes.accept',
      c.manager,
    );
    expect(c.orders.getCustomerQuoteOrderFacts).toHaveBeenCalledWith(
      identity,
      ORDER,
      5,
      c.manager,
      'quotes.accept',
    );
    expect(c.quotes.lockFinalForAcceptance).toHaveBeenCalledTimes(2);
    expect(c.quotes.verifyAcceptancePrice).toHaveBeenCalledTimes(1);
    expect(c.quotes.markAccepted).toHaveBeenCalledWith(
      c.manager,
      { id: QUOTE },
      CUSTOMER,
      REQUEST,
      'DEVELOPMENT_SIMULATED',
    );
    expect(c.orders.markQuoteConfirmed).toHaveBeenCalledWith(
      identity,
      ORDER,
      5,
      QUOTE,
      expect.any(Date),
      REQUEST,
      c.manager,
      {
        source: 'DEVELOPMENT_SIMULATED',
        requiresReturnInspection: false,
        storageRequested: false,
      },
    );
    expect(c.complete).toHaveBeenCalledWith(
      c.manager,
      'receipt',
      CUSTOMER,
      200,
      { ...c.confirmed, agreementSummary: c.agreementSummary },
    );
    expect(c.complete.mock.invocationCallOrder[0]).toBeGreaterThan(
      c.orders.markQuoteConfirmed.mock.invocationCallOrder[0],
    );
  });

  it('replays only an authorized exact receipt without routing, repricing or another mutation', async () => {
    const c = setup();
    c.begin.mockImplementation(async (_m, req) =>
      Object.assign(new IdempotencyKeyEntity(), {
        scope: req.scope,
        requestHash: req.requestHash,
        status: IdempotencyStatus.COMPLETED,
        userId: CUSTOMER,
        responseStatus: 200,
        responseBody: { ...c.confirmed, agreementSummary: c.agreementSummary },
      }),
    );
    await expect(c.service.accept(input)).resolves.toMatchObject(c.confirmed);
    expect(c.routing.getRoute).not.toHaveBeenCalled();
    expect(c.quotes.markAccepted).not.toHaveBeenCalled();
    expect(c.orders.markQuoteConfirmed).not.toHaveBeenCalled();
    expect(c.complete).not.toHaveBeenCalled();
    c.orders.getOwnedQuoteOrderReference.mockRejectedValueOnce(
      new Error('no ownership'),
    );
    await expect(c.service.accept(input)).rejects.toThrow('no ownership');
    expect(c.begin).toHaveBeenCalledTimes(1);
  });
  it('rejects when the idempotency key is reused with another canonical request', async () => {
    const c = setup();
    c.begin.mockResolvedValue(
      Object.assign(new IdempotencyKeyEntity(), { requestHash: 'different' }),
    );
    await expect(c.service.accept(input)).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_CONFLICT',
    });
    expect(c.routing.getRoute).not.toHaveBeenCalled();
  });
  it('rejects an invalid stored receipt even if the request key matches', async () => {
    const c = setup();
    c.begin.mockImplementation(async (_m, req) =>
      Object.assign(new IdempotencyKeyEntity(), {
        scope: req.scope,
        requestHash: req.requestHash,
        status: IdempotencyStatus.COMPLETED,
        userId: ORDER,
        responseStatus: 200,
        responseBody: c.confirmed,
      }),
    );
    await expect(c.service.accept(input)).rejects.toMatchObject({
      code: 'QUOTE_REPLAY_INVALID',
    });
    expect(c.routing.getRoute).not.toHaveBeenCalled();
  });
  it('rejects a stale or unauthorized order before route lookup', async () => {
    const c = setup();
    c.orders.getCustomerQuoteOrderFacts.mockRejectedValueOnce(
      new Error('stale'),
    );
    await expect(c.service.accept(input)).rejects.toThrow('stale');
    expect(c.routing.getRoute).not.toHaveBeenCalled();
    expect(c.quotes.markAccepted).not.toHaveBeenCalled();
  });
  it('rejects a draft before accepting', async () => {
    const c = setup();
    c.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
      ...c.order,
      status: OrderStatus.DRAFT,
    });
    await expect(c.service.accept(input)).rejects.toMatchObject({
      code: 'ORDER_CONFIRMATION_CONFLICT',
    });
    expect(c.routing.getRoute).not.toHaveBeenCalled();
  });
  it('does not mutate if price changed or a resource check fails', async () => {
    const c = setup();
    c.quotes.verifyAcceptancePrice.mockRejectedValueOnce(
      new Error('price changed'),
    );
    await expect(c.service.accept(input)).rejects.toThrow('price changed');
    expect(c.quotes.markAccepted).not.toHaveBeenCalled();
    vi.spyOn(c.resources, 'confirm').mockImplementationOnce(() => {
      throw new Error('no resources');
    });
    await expect(c.service.accept(input)).rejects.toThrow('no resources');
    expect(c.quotes.markAccepted).not.toHaveBeenCalled();
    expect(c.complete).not.toHaveBeenCalled();
  });
  it('does not complete a receipt when any persist/audit operation fails', async () => {
    const c = setup();
    c.orders.markQuoteConfirmed.mockRejectedValueOnce(
      new Error('history or audit failure'),
    );
    await expect(c.service.accept(input)).rejects.toThrow(
      'history or audit failure',
    );
    expect(c.complete).not.toHaveBeenCalled();
  });
  it('checks the demo gate even before authorizing or replaying', async () => {
    const c = setup();
    c.policy.assertEnabled.mockImplementation(() => {
      throw new Error('disabled');
    });
    await expect(c.service.accept(input)).rejects.toThrow('disabled');
    expect(c.dataSource.transaction).not.toHaveBeenCalled();
  });
  it('rejects false or missing consent and never reads the order', async () => {
    const c = setup();
    await expect(
      c.service.accept({ ...input, consent: false as unknown as true }),
    ).rejects.toMatchObject({ code: 'QUOTE_ACCEPT_INPUT_INVALID' });
    expect(c.dataSource.transaction).not.toHaveBeenCalled();
  });
});

describe('Booking acceptance input and simulated resource boundary', () => {
  const body = {
    expectedVersion: 5,
    requestHash: 'a'.repeat(64),
    consent: true,
  };
  it.each([
    { consent: false },
    { consent: 'true' },
    { consent: undefined },
    { expectedVersion: 0 },
    { requestHash: 'bad' },
  ])('rejects invalid input %j', async (invalid) => {
    expect(
      await validate(plainToInstance(QuoteAcceptDto, { ...body, ...invalid })),
    ).not.toEqual([]);
  });
  it('accepts the approved body only', async () => {
    expect(
      await validate(plainToInstance(QuoteAcceptDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).toEqual([]);
    expect(
      await validate(
        plainToInstance(QuoteAcceptDto, { ...body, acceptedBy: CUSTOMER }),
        { whitelist: true, forbidNonWhitelisted: true },
      ),
    ).not.toEqual([]);
  });
  it('only yields the simulation marker for a valid future window', () => {
    const c = setup();
    expect(c.resources.confirm(window, new Date('2098-12-09T00:00:00Z'))).toBe(
      'DEVELOPMENT_SIMULATED',
    );
    expect(() => c.resources.confirm(window, new Date(window.startAt))).toThrow(
      'future valid',
    );
    expect(() =>
      c.resources.confirm(
        { ...window, endAt: window.startAt },
        new Date('2098-12-09T00:00:00Z'),
      ),
    ).toThrow('future valid');
  });
});
