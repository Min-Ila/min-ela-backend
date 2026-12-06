import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QueryFailedError,
  type DataSource,
  type EntityManager,
  type Repository,
} from 'typeorm';

import type { AuthenticationContext } from '../../auth/auth-request.interface.js';
import {
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from '../../idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import type { UserEntity } from '../../users/user.entity.js';
import { UserStatus } from '../../users/user-status.enum.js';
import { AuditCorrelation } from '../../audit/audit-event.js';
import { ForbiddenException } from '@nestjs/common';
import type { GeographyAccessService } from './geography-access.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { DeliveryZone } from '../entities/delivery-zone.entity.js';
import { DeliveryZonesService } from './delivery-zones.service.js';

describe('DeliveryZonesService', () => {
  let service: DeliveryZonesService;

  const repository = {
    find: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
  };
  const idempotency = new IdempotencyService();
  const query = vi.fn();
  const update = vi.fn();
  const findOneByOrFail = vi.fn();
  const getRepository = vi.fn(() => repository);
  const manager = {
    getRepository,
    query,
    update,
    findOneByOrFail,
    queryRunner: { isTransactionActive: true },
  } as unknown as EntityManager;
  let receipts: Map<string, IdempotencyKeyEntity>;
  let pending: Map<string, IdempotencyKeyEntity>;
  let commitError: Error | undefined;
  const transaction = vi.fn(
    async (
      _isolation: string,
      work: (manager: EntityManager) => Promise<unknown>,
    ) => {
      pending = new Map(
        Array.from(receipts, ([key, record]) => [key, { ...record }]),
      );
      const result = await work(manager);
      if (commitError) throw commitError;
      receipts = pending;
      return result;
    },
  );
  const dataSource = { transaction } as unknown as DataSource;
  const audit = new AuditService();
  const append = vi.spyOn(audit, 'append');
  const requireCurrentAdmin = vi.fn();
  const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const staff = {
    kind: 'staff-session',
    sessionId: 'staff-fixture',
    account: {
      id: actorId,
      roleId: 1,
      role: { id: 1, code: RoleCode.ADMIN },
      status: UserStatus.ACTIVE,
    } as UserEntity,
  } as const satisfies AuthenticationContext;
  const context = {
    authentication: staff,
    actorId,
    request: AuditCorrelation.fromResponse({
      getHeader: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    }),
  };

  function makeZone(isServiceable = false): DeliveryZone {
    return Object.assign(new DeliveryZone(), {
      id: 1,
      name: 'Damascus Zone',
      isServiceable,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    append.mockResolvedValue(undefined);
    requireCurrentAdmin.mockResolvedValue(context.actorId);
    receipts = new Map();
    commitError = undefined;
    getRepository.mockReturnValue(repository);
    // Simulate the caller's transaction staging and the existing public reservation.
    query.mockImplementation(
      async (
        _sql: string,
        [actorKey, scope, requestKey, requestHash]: string[],
      ) => {
        const id = JSON.stringify([actorKey, scope, requestKey]);
        if (!pending.has(id)) {
          pending.set(
            id,
            Object.assign(new IdempotencyKeyEntity(), {
              id,
              requestHash,
              status: IdempotencyStatus.IN_PROGRESS,
            }),
          );
        }
      },
    );
    findOneByOrFail.mockImplementation(
      async (_entity, { actorKey, scope, requestKey }) =>
        pending.get(JSON.stringify([actorKey, scope, requestKey])),
    );
    update.mockImplementation(async (_entity, { id, status }, delta) => {
      const record = pending.get(id);
      if (record?.status !== status) return { affected: 0 };
      Object.assign(record!, delta);
      return { affected: 1 };
    });

    repository.create.mockImplementation((data) =>
      Object.assign(new DeliveryZone(), data),
    );

    service = new DeliveryZonesService(
      repository as unknown as Repository<DeliveryZone>,
      dataSource,
      audit,
      { requireCurrentAdmin } as unknown as GeographyAccessService,
      idempotency,
    );
  });

  it('finds a delivery zone using a minimal projection', async () => {
    repository.findOne.mockResolvedValue(makeZone(true));

    await expect(service.findById(1)).resolves.toEqual({
      id: 1,
      isServiceable: true,
    });

    expect(repository.findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: 1 },
      select: { id: true, isServiceable: true },
    });
  });

  it('returns null when a delivery zone does not exist', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.findById(999)).resolves.toBeNull();

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 999 },
      select: { id: true, isServiceable: true },
    });
  });

  it('uses the supplied transaction manager for the lookup', async () => {
    const transactionRepository = {
      findOne: vi.fn().mockResolvedValue(makeZone(false)),
    };
    const transactionManager = {
      getRepository: vi.fn().mockReturnValue(transactionRepository),
    } as unknown as EntityManager;

    await expect(service.findById(1, transactionManager)).resolves.toEqual({
      id: 1,
      isServiceable: false,
    });

    expect(transactionManager.getRepository).toHaveBeenCalledExactlyOnceWith(
      DeliveryZone,
    );
    expect(transactionRepository.findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: 1 },
      select: { id: true, isServiceable: true },
    });
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('returns all delivery zones', async () => {
    repository.find.mockResolvedValue([
      makeZone(false),
      Object.assign(makeZone(true), {
        id: 2,
        name: 'Second Zone',
      }),
    ]);

    expect(await service.findAll()).toMatchObject([
      { id: 1, isServiceable: false },
      { id: 2, isServiceable: true },
    ]);

    expect(repository.find).toHaveBeenCalledWith({
      order: { id: 'ASC' },
    });
  });

  it('creates a zone with service disabled by default', async () => {
    repository.save.mockResolvedValue(makeZone(false));

    const result = await service.create({ name: 'Damascus Zone' }, context);

    expect(repository.create).toHaveBeenCalledWith({
      name: 'Damascus Zone',
      isServiceable: false,
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(result.isServiceable).toBe(false);
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      principal: { type: 'USER', actorId: context.actorId },
      request: context.request,
      eventCategory: 'BUSINESS',
      eventVersion: 1,
      action: 'DELIVERY_ZONE_CREATED',
      entityType: 'delivery_zone',
      entityId: '1',
      afterValue: { name: 'Damascus Zone', isServiceable: false },
    });
  });

  it('rejects a duplicate zone name', async () => {
    const driverError = Object.assign(new Error('Duplicate key'), {
      code: '23505',
      constraint: 'UQ_03aaaa541dc091f178fcc2124d7',
    });

    repository.save.mockRejectedValue(
      new QueryFailedError('INSERT', [], driverError),
    );

    await expect(
      service.create({ name: 'Damascus Zone' }, context),
    ).rejects.toMatchObject({
      code: 'DELIVERY_ZONE_NAME_ALREADY_EXISTS',
    });
    expect(append).not.toHaveBeenCalled();
  });

  it('propagates unexpected database errors', async () => {
    const error = new Error('Database unavailable');

    repository.save.mockRejectedValue(error);

    await expect(
      service.create({ name: 'Damascus Zone' }, context),
    ).rejects.toBe(error);
    expect(append).not.toHaveBeenCalled();
  });

  it('changes zone status explicitly', async () => {
    repository.findOne.mockResolvedValue(makeZone(false));

    repository.save.mockImplementation(async (entity) => entity);

    const result = await service.changeStatus(
      1,
      { isServiceable: true },
      context,
    );

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        isServiceable: true,
      }),
    );

    expect(result.isServiceable).toBe(true);
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      principal: { type: 'USER', actorId: context.actorId },
      request: context.request,
      eventCategory: 'BUSINESS',
      eventVersion: 1,
      action: 'DELIVERY_ZONE_STATUS_CHANGED',
      entityType: 'delivery_zone',
      entityId: '1',
      beforeValue: { isServiceable: false },
      afterValue: { isServiceable: true },
    });
  });

  it('does not save when status is unchanged', async () => {
    repository.findOne.mockResolvedValue(makeZone(true));

    const result = await service.changeStatus(
      1,
      { isServiceable: true },
      context,
    );

    expect(result.isServiceable).toBe(true);

    expect(repository.save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('rejects an unknown delivery zone', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.changeStatus(999, { isServiceable: false }, context),
    ).rejects.toMatchObject({
      code: 'DELIVERY_ZONE_NOT_FOUND',
    });

    expect(repository.save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it.each([
    {
      permission: 'delivery_zones.create',
      invoke: () => service.create({ name: 'Zone' }, context),
    },
    {
      permission: 'delivery_zones.update',
      invoke: () => service.changeStatus(1, { isServiceable: true }, context),
    },
  ])(
    'checks $permission in the owning transaction before touching a zone',
    async ({ permission, invoke }) => {
      requireCurrentAdmin.mockRejectedValue(new ForbiddenException());
      await expect(invoke()).rejects.toBeInstanceOf(ForbiddenException);
      expect(requireCurrentAdmin).toHaveBeenCalledExactlyOnceWith(
        manager,
        staff,
        permission,
      );
      expect(getRepository).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    },
  );

  describe('rename', () => {
    const name = '\u062f\u0645\u0634\u0642\n\u4e2d\u6587';
    const rename = (key = 'valid-key', target = 1, value = name) =>
      service.renameDeliveryZone(target, { name: value }, key, context);

    beforeEach(() => {
      repository.findOne.mockImplementation(async ({ where }) =>
        Object.assign(makeZone(true), { id: where.id }),
      );
      repository.save.mockImplementation(async (zone) =>
        Object.assign(zone, { updatedAt: new Date('2026-02-01') }),
      );
    });

    it('authorizes after reservation and before the zone lock, and commits one Audit then a receipt', async () => {
      const view = await rename();

      expect(transaction).toHaveBeenCalledExactlyOnceWith(
        'READ COMMITTED',
        expect.any(Function),
      );
      expect(requireCurrentAdmin).toHaveBeenCalledExactlyOnceWith(
        manager,
        staff,
        'delivery_zones.update',
      );
      expect(query).toHaveBeenCalledBefore(requireCurrentAdmin);
      expect(requireCurrentAdmin).toHaveBeenCalledBefore(repository.findOne);
      expect(repository.findOne).toHaveBeenCalledExactlyOnceWith({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(view).toEqual({
        ...makeZone(true),
        name,
        updatedAt: new Date('2026-02-01'),
      });
      expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
        principal: { type: 'USER', actorId },
        request: context.request,
        eventCategory: 'BUSINESS',
        eventVersion: 1,
        action: 'DELIVERY_ZONE_RENAMED',
        entityType: 'delivery_zone',
        entityId: '1',
        beforeValue: { name: 'Damascus Zone' },
        afterValue: { name },
      });
      expect(repository.save).toHaveBeenCalledBefore(append);
      expect(append).toHaveBeenCalledBefore(update);
      expect(receipts.values().next().value).toMatchObject({
        status: IdempotencyStatus.COMPLETED,
        userId: actorId,
        responseStatus: 200,
        responseBody: { name, isServiceable: true },
      });
    });

    it('rechecks authority and serves the completed response without touching the zone or Audit again', async () => {
      const view = await rename();
      await expect(rename()).resolves.toEqual(view);
      expect(requireCurrentAdmin).toHaveBeenCalledTimes(2);
      expect(repository.findOne).toHaveBeenCalledTimes(1);
      expect(append).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(1);

      requireCurrentAdmin.mockRejectedValue(new ForbiddenException());
      const readReceipt = vi.spyOn(idempotency, 'response');
      try {
        await expect(rename()).rejects.toBeInstanceOf(ForbiddenException);
        await expect(rename('valid-key', 2)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        expect(readReceipt).not.toHaveBeenCalled();
        expect(append).toHaveBeenCalledTimes(1);
      } finally {
        readReceipt.mockRestore();
      }
    });

    it('includes the validated name and canonical target in the fingerprint', async () => {
      await rename();
      await expect(rename('valid-key', 2)).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
      await expect(rename('valid-key', 1, 'another')).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
      expect(repository.findOne).toHaveBeenCalledTimes(1);
    });

    it('isolates the same key across current local actor IDs', async () => {
      const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      await rename();
      requireCurrentAdmin.mockResolvedValue(other);
      await service.renameDeliveryZone(
        2,
        { name: 'Another zone' },
        'valid-key',
        {
          ...context,
          authentication: {
            ...staff,
            account: { ...staff.account, id: other },
          },
        },
      );
      expect(receipts.size).toBe(2);
      expect(append).toHaveBeenCalledTimes(2);
    });

    it('completes an inactive zone no-op and replays without a write or Audit', async () => {
      repository.findOne.mockResolvedValue(makeZone(false));
      const view = await rename('valid-key', 1, 'Damascus Zone');
      await expect(rename('valid-key', 1, 'Damascus Zone')).resolves.toEqual(
        view,
      );
      expect(view.isServiceable).toBe(false);
      expect(repository.save).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('denies a valid receipt whose bound user does not match the current actor', async () => {
      await rename();
      requireCurrentAdmin.mockResolvedValue(
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      );
      await expect(rename()).rejects.toThrow(
        'Invalid delivery zone rename receipt',
      );
      expect(append).toHaveBeenCalledTimes(1);
    });

    it('rolls back a reservation when no zone exists', async () => {
      repository.findOne.mockResolvedValue(null);
      await expect(rename()).rejects.toMatchObject({
        code: 'DELIVERY_ZONE_NOT_FOUND',
      });
      expect(receipts.size).toBe(0);
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      ['UQ_03aaaa541dc091f178fcc2124d7', true],
      ['another_constraint', false],
    ])(
      'maps only the zone name uniqueness violation (%s)',
      async (constraint, isDuplicate) => {
        const failure = new QueryFailedError(
          'UPDATE',
          [],
          Object.assign(new Error('Duplicate key'), {
            code: '23505',
            constraint,
          }),
        );
        repository.save.mockRejectedValue(failure);

        const result = expect(rename()).rejects;
        if (isDuplicate)
          await result.toMatchObject({
            code: 'DELIVERY_ZONE_NAME_ALREADY_EXISTS',
          });
        else await result.toBe(failure);
        expect(append).not.toHaveBeenCalled();
        expect(receipts.size).toBe(0);
      },
    );

    it('does not complete the receipt when Audit fails', async () => {
      append.mockRejectedValue(new Error('audit failed'));
      await expect(rename()).rejects.toThrow('audit failed');
      expect(update).not.toHaveBeenCalled();
      expect(receipts.size).toBe(0);
    });

    it('does not release a success result or retain the staged receipt when commit fails', async () => {
      commitError = new Error('commit failed');
      await expect(rename()).rejects.toBe(commitError);
      expect(update).toHaveBeenCalledTimes(1);
      expect(receipts.size).toBe(0);
    });

    it.each([undefined, '', 'has a space', 'one,two', 'a'.repeat(201)])(
      'validates the existing key grammar before starting a transaction (%s)',
      async (key) => {
        await expect(
          service.renameDeliveryZone(1, { name }, key, context),
        ).rejects.toMatchObject({
          code: 'INVALID_IDEMPOTENCY_KEY',
        });
        expect(transaction).not.toHaveBeenCalled();
      },
    );
  });
});
