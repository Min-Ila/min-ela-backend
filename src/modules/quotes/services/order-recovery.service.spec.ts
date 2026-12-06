import { QueryFailedError } from 'typeorm';
import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { AuditService } from '../../../audit/audit.service.js';
import type { JwtIdentity } from '../../../auth/jwt-identity.interface.js';
import {
  IdempotencyService,
  ORDER_RESCHEDULING_RECOVERY_SCOPE,
} from '../../../idempotency/idempotency.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../../idempotency/idempotency-key.entity.js';
import { OrderStatus } from '../../../orders/enums/order-status.enum.js';
import type { OrderQuoteReader } from '../../../orders/services/order-quote-reader.js';
import { QuoteEntity } from '../entities/quote.entity.js';
import { QuoteStatus } from '../quote.enums.js';
import { OrderRecoveryService } from './order-recovery.service.js';

const ORDER = '00000000-0000-4000-8000-000000000002';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const QUOTE = '00000000-0000-4000-8000-000000000003';
const REQUEST_ID = '00000000-0000-4000-8000-000000000099';
const AS_OF = new Date('2026-12-10T09:00:00.000Z');
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const summary = {
  id: ORDER,
  orderNumber: 'ORD-000007',
  serviceId: 3,
  packageId: null,
  status: OrderStatus.DRAFT,
  version: 7,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
};
const locked = {
  orderId: ORDER,
  customerId: CUSTOMER,
  version: 6,
  status: OrderStatus.AWAITING_APPROVAL,
} as const;

function setup(
  active: { expiresAt: Date } | null,
  stored?: { status: number; body: unknown; userId?: string },
) {
  const calls: string[] = [];
  const quotes = {
    findOne: vi.fn(async () => {
      calls.push('lockQuote');
      return active && { id: QUOTE, quoteNo: 1, ...active };
    }),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager = {
    getRepository: vi.fn((entity: unknown) => {
      if (entity === QuoteEntity) return quotes;
      throw new Error('Unexpected repository');
    }),
    query: vi.fn().mockResolvedValue([{ asOf: AS_OF }]),
  };
  const dataSource = {
    transaction: vi.fn(async (work: (value: typeof manager) => unknown) =>
      work(manager),
    ),
  };
  const orders = {
    readOwnedForRecovery: vi.fn(async () => {
      calls.push('authorize');
      return { orderId: ORDER, customerId: CUSTOMER };
    }),
    lockForRecovery: vi.fn(async () => {
      calls.push('lockOrder');
      return locked;
    }),
    markRecovered: vi.fn(async () => {
      calls.push('markOrder');
      return summary;
    }),
  };
  const audit = { append: vi.fn().mockResolvedValue(undefined) };
  const idempotency = new IdempotencyService();
  const begin = vi
    .spyOn(idempotency, 'begin')
    .mockImplementation(async (_manager, request) => {
      calls.push('begin');
      return {
        id: 'receipt',
        requestHash: request.requestHash,
        userId: stored?.userId ?? CUSTOMER,
        status: stored
          ? IdempotencyStatus.COMPLETED
          : IdempotencyStatus.IN_PROGRESS,
        responseStatus: stored?.status ?? null,
        responseBody: stored?.body ?? null,
      } as unknown as IdempotencyKeyEntity;
    });
  const complete = vi
    .spyOn(idempotency, 'complete')
    .mockResolvedValue(undefined);
  const service = new OrderRecoveryService(
    dataSource as unknown as DataSource,
    orders as unknown as OrderQuoteReader,
    audit as unknown as AuditService,
    idempotency,
  );
  // null models an absent header; a default parameter would mask undefined.
  const recover = (key: string | null = 'key-1') =>
    service.recoverForRescheduling({
      identity,
      orderId: ORDER.toUpperCase(),
      expectedVersion: 6,
      idempotencyKey: key ?? undefined,
      requestId: REQUEST_ID,
    });
  return { recover, calls, quotes, orders, audit, begin, complete, dataSource };
}

describe('OrderRecoveryService (ORD-01)', () => {
  it('locks the order before the quote and supersedes a still-valid offer', async () => {
    const ctx = setup({ expiresAt: new Date(AS_OF.getTime() + 1) });
    await expect(ctx.recover()).resolves.toEqual(summary);
    expect(ctx.calls).toEqual([
      'authorize',
      'begin',
      'lockOrder',
      'lockQuote',
      'markOrder',
    ]);
    expect(ctx.orders.lockForRecovery).toHaveBeenCalledWith(
      ORDER,
      identity,
      6,
      expect.anything(),
    );
    expect(ctx.quotes.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderId: ORDER, status: QuoteStatus.ACTIVE },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(ctx.quotes.update).toHaveBeenCalledWith(
      { id: QUOTE, orderId: ORDER, status: QuoteStatus.ACTIVE },
      { status: QuoteStatus.SUPERSEDED },
    );
    expect(ctx.audit.append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'QUOTE_WITHDRAWN_FOR_RESCHEDULING',
        entityId: QUOTE,
        beforeValue: { status: QuoteStatus.ACTIVE },
        afterValue: {
          quoteNo: 1,
          status: QuoteStatus.SUPERSEDED,
          reason: 'APPOINTMENT_EXPIRED',
        },
      }),
    );
    expect(ctx.complete).toHaveBeenCalledWith(
      expect.anything(),
      'receipt',
      CUSTOMER,
      200,
      summary,
    );
  });

  it('records an offer already past its own expiry as EXPIRED', async () => {
    const ctx = setup({ expiresAt: AS_OF });
    await ctx.recover();
    expect(ctx.quotes.update).toHaveBeenCalledWith(expect.anything(), {
      status: QuoteStatus.EXPIRED,
    });
  });

  it('leaves rejected and earlier terminal quotes untouched when none is active', async () => {
    const ctx = setup(null);
    await expect(ctx.recover()).resolves.toEqual(summary);
    expect(ctx.quotes.update).not.toHaveBeenCalled();
    expect(ctx.audit.append).not.toHaveBeenCalled();
    expect(ctx.orders.markRecovered).toHaveBeenCalled();
  });

  it('fails the whole command if the quote changed under the lock', async () => {
    const ctx = setup({ expiresAt: new Date(AS_OF.getTime() + 1) });
    ctx.quotes.update.mockResolvedValueOnce({ affected: 0 });
    await expect(ctx.recover()).rejects.toMatchObject({
      code: 'QUOTE_STATE_CONFLICT',
    });
    expect(ctx.orders.markRecovered).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
  });

  it('replays the stored result after authorization without new writes', async () => {
    const ctx = setup(null, { status: 200, body: summary });
    await expect(ctx.recover()).resolves.toEqual(summary);
    expect(ctx.calls).toEqual(['authorize', 'begin']);
    expect(ctx.begin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scope: ORDER_RESCHEDULING_RECOVERY_SCOPE }),
    );
  });

  it.each([
    ['another customer', { userId: '00000000-0000-4000-8000-000000000009' }],
    ['another order', { body: { ...summary, id: QUOTE } }],
    ['a non-success status', { status: 409 }],
  ])('refuses to replay a receipt for %s', async (_label, change) => {
    const ctx = setup(null, { status: 200, body: summary, ...change });
    await expect(ctx.recover()).rejects.toMatchObject({
      code: 'ORDER_RECOVERY_REPLAY_INVALID',
    });
  });

  it('requires an idempotency key before any database work', async () => {
    const ctx = setup(null);
    await expect(ctx.recover(null)).rejects.toMatchObject({
      code: 'INVALID_IDEMPOTENCY_KEY',
    });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('maps serialization failures to a retryable conflict', async () => {
    const ctx = setup(null);
    ctx.orders.lockForRecovery.mockRejectedValueOnce(
      new QueryFailedError('SELECT', [], {
        code: '40P01',
      } as unknown as Error),
    );
    await expect(ctx.recover()).rejects.toMatchObject({
      code: 'ORDER_RECOVERY_CONFLICT',
    });
  });
});
