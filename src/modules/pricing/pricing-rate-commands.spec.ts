import { QueryFailedError, type DataSource, type EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AuditCorrelation } from '../../audit/audit-event.js';
import type { AuditService } from '../../audit/audit.service.js';
import type { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { PriceRate } from './entities/price-rate.entity.js';
import { PricingRateCommands } from './pricing-rate-commands.js';
import {
  type PricingRateCompatibility,
  RateCompatibilityError,
} from './pricing-rate-compatibility.js';

const id = '00000000-0000-4000-8000-000000000001';
const nextId = '00000000-0000-4000-8000-000000000002';
const effectiveAt = new Date('2026-12-04T10:00:00Z');
const context = {
  actorId: 'actor',
  subject: 'auth0|actor',
  request: AuditCorrelation.fromTrustedRequestId(nextId),
  idempotencyKey: 'key',
  revalidateAuthorization: async () => undefined,
};
const input = {
  rateType: 'BOX_RENTAL_DAILY',
  pricingUnit: 'PER_UNIT_DAY',
  currencyCode: 'SYP',
  amount: '0',
  reason: 'initial',
};
const current = {
  ...input,
  id,
  amount: '12.3456',
  serviceId: null,
  packageId: null,
  componentId: null,
  deliveryZoneId: null,
  effectiveFrom: new Date('2026-12-03T10:00:00Z'),
  effectiveTo: null,
};
const created = {
  ...current,
  id: nextId,
  amount: '0.0000',
  effectiveFrom: effectiveAt,
};

function setup() {
  const db = {
    query: vi
      .fn()
      .mockResolvedValue([{ effectiveAt, current: true, canClose: true }]),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: nextId }] }),
    findOneByOrFail: vi.fn().mockResolvedValue(created),
    findOne: vi.fn().mockResolvedValue(current),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager = db as unknown as EntityManager;
  const transaction = vi.fn(
    async (run: (manager: EntityManager) => Promise<unknown>) => run(manager),
  );
  const audit = { append: vi.fn() };
  const compatibility = { validate: vi.fn() };
  const record = { id: 'key-record', userId: 'actor' };
  const idempotency = {
    identify: vi.fn().mockReturnValue('identified'),
    begin: vi.fn().mockResolvedValue(record),
    assertMatchingRequest: vi.fn(),
    response: vi.fn().mockReturnValue(null),
    complete: vi.fn(),
  };
  const commands = new PricingRateCommands(
    { transaction } as unknown as DataSource,
    compatibility as unknown as PricingRateCompatibility,
    audit as unknown as AuditService,
    idempotency as unknown as IdempotencyService,
  );
  return {
    commands,
    db,
    manager,
    transaction,
    audit,
    compatibility,
    idempotency,
  };
}

describe('PricingRateCommands', () => {
  it('creates zero at the database instant and uses one transaction for checks, audit and idempotency', async () => {
    const { commands, db, manager, audit, compatibility, idempotency } =
      setup();
    const result = await commands.create(input, context);
    expect(result).toMatchObject({
      amount: '0.0000',
      effectiveFrom: effectiveAt.toISOString(),
      effectiveTo: null,
    });
    expect(compatibility.validate).toHaveBeenCalledWith(
      expect.objectContaining(input),
      manager,
    );
    expect(db.insert).toHaveBeenCalledWith(
      PriceRate,
      expect.objectContaining({ amount: '0', effectiveFrom: effectiveAt }),
    );
    expect(db.insert.mock.calls[0]?.[1]).not.toHaveProperty('reason');
    expect(audit.append).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        action: 'PRICE_RATE_CREATED',
        principal: { actorId: 'actor', type: 'USER' },
        request: context.request,
        entityId: nextId,
        afterValue: result,
      }),
    );
    expect(idempotency.begin).toHaveBeenCalledWith(manager, 'identified');
    expect(idempotency.complete).toHaveBeenCalledWith(
      manager,
      'key-record',
      'actor',
      201,
      result,
    );
  });

  it.each([
    { amount: '1.00001' },
    { reason: ' ' },
    { currencyCode: 'EUR' },
    { pricingUnit: 'FIXED' },
    { effectiveTo: null },
  ])('rejects invalid input %o before opening a transaction', async (patch) => {
    const { commands, transaction } = setup();
    await expect(
      commands.create({ ...input, ...patch }, context),
    ).rejects.toMatchObject({ code: 'INVALID_RATE_INPUT' });
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(['RATE_SERVICE_NOT_FOUND', 'RATE_SCOPE_INCOMPATIBLE'] as const)(
    'rejects %s without writing',
    async (code) => {
      const { commands, db, compatibility } = setup();
      compatibility.validate.mockRejectedValue(
        new RateCompatibilityError(code, 'Rejected'),
      );
      await expect(commands.create(input, context)).rejects.toMatchObject({
        code,
      });
      expect(db.insert).not.toHaveBeenCalled();
    },
  );

  it('replays a successful request without validating or writing again', async () => {
    const { commands, idempotency, db, audit, compatibility } = setup();
    const body = { id: nextId };
    idempotency.response.mockReturnValue({ body, status: 201 });
    await expect(commands.create(input, context)).resolves.toEqual(body);
    expect(compatibility.validate).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(audit.append).not.toHaveBeenCalled();
  });

  it('revalidates in the command transaction before consulting a stored replay', async () => {
    const { commands, manager, idempotency, db, audit } = setup();
    idempotency.response.mockReturnValue({ body: { id: nextId }, status: 201 });
    const revalidateAuthorization = vi
      .fn()
      .mockRejectedValue(new Error('Revoked'));
    await expect(
      commands.create(input, { ...context, revalidateAuthorization }),
    ).rejects.toThrow('Revoked');
    expect(revalidateAuthorization).toHaveBeenCalledExactlyOnceWith(manager);
    expect(idempotency.begin).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(audit.append).not.toHaveBeenCalled();
  });

  it('maps a rate exclusion violation to a domain conflict', async () => {
    const { commands, db } = setup();
    db.insert.mockRejectedValue(
      new QueryFailedError(
        'INSERT',
        [],
        Object.assign(new Error('overlap'), {
          code: '23P01',
          constraint: 'EX_price_rates_effective_period',
        }),
      ),
    );
    await expect(commands.create(input, context)).rejects.toMatchObject({
      code: 'PRICE_RATE_OVERLAP',
    });
  });

  it('locks the old rate and replaces it at a shared boundary without changing the historical amount', async () => {
    const { commands, db, manager, audit } = setup();
    const result = await commands.replace(id, input, context);
    expect(db.findOne).toHaveBeenCalledWith(PriceRate, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(db.update).toHaveBeenCalledExactlyOnceWith(PriceRate, id, {
      effectiveTo: effectiveAt,
    });
    expect(db.insert).toHaveBeenCalledWith(
      PriceRate,
      expect.objectContaining({ effectiveFrom: effectiveAt }),
    );
    expect(result).toMatchObject({
      retiredRateId: id,
      newRate: { effectiveFrom: effectiveAt.toISOString() },
    });
    expect(audit.append).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        action: 'PRICE_RATE_REPLACED',
        beforeValue: expect.objectContaining({ amount: '12.3456' }),
        afterValue: expect.objectContaining({
          retiredRate: expect.objectContaining({
            amount: '12.3456',
            effectiveTo: effectiveAt.toISOString(),
          }),
        }),
      }),
    );
  });

  it.each([
    [
      'PRICE_RATE_NOT_FOUND',
      (db: ReturnType<typeof setup>['db']) =>
        db.findOne.mockResolvedValue(null),
    ],
    [
      'PRICE_RATE_NOT_CURRENT',
      (db: ReturnType<typeof setup>['db']) =>
        db.query.mockResolvedValue([{ current: false }]),
    ],
    [
      'PRICE_RATE_INTERVAL_TOO_SHORT',
      (db: ReturnType<typeof setup>['db']) =>
        db.query.mockResolvedValue([{ current: true, canClose: false }]),
    ],
    [
      'PRICE_RATE_KEY_MISMATCH',
      (db: ReturnType<typeof setup>['db']) =>
        db.findOne.mockResolvedValue({ ...current, rateType: 'BOX_DEPOSIT' }),
    ],
  ])(
    'rejects replacement with %s before modifying history',
    async (code, configure) => {
      const { commands, db } = setup();
      configure(db);
      await expect(commands.replace(id, input, context)).rejects.toMatchObject({
        code,
      });
      expect(db.update).not.toHaveBeenCalled();
      expect(db.insert).not.toHaveBeenCalled();
    },
  );

  it('propagates audit failure out of the transaction without completing idempotency', async () => {
    const { commands, audit, idempotency } = setup();
    const failure = new Error('audit unavailable');
    audit.append.mockRejectedValue(failure);
    await expect(commands.replace(id, input, context)).rejects.toBe(failure);
    expect(idempotency.complete).not.toHaveBeenCalled();
  });

  it('validates retirement inputs and rejects required-rate retirement without any mutation', async () => {
    const { commands, db, audit, idempotency } = setup();
    await expect(
      commands.retire('bad-id', 'reason', context),
    ).rejects.toMatchObject({ code: 'INVALID_RATE_ID' });
    await expect(commands.retire(id, ' ', context)).rejects.toMatchObject({
      code: 'INVALID_RATE_INPUT',
    });
    db.findOne.mockResolvedValueOnce(null);
    await expect(commands.retire(id, 'reason', context)).rejects.toMatchObject({
      code: 'PRICE_RATE_NOT_FOUND',
    });
    await expect(commands.retire(id, 'reason', context)).rejects.toMatchObject({
      code: 'PRICE_RATE_RETIREMENT_REQUIRES_REPLACEMENT',
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(audit.append).not.toHaveBeenCalled();
    expect(idempotency.complete).not.toHaveBeenCalled();
  });
});
