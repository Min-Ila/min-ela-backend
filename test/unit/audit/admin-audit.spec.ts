import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import {
  HEADERS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import type { DataSource, EntityManager } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminAuditController } from '../../../project/src/audit/admin-audit.controller.js';
import { AdminAuditQueryService } from '../../../project/src/audit/admin-audit-query.service.js';
import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { projectAuditEvent } from '../../../project/src/audit/audit-projections.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import {
  auditDetailsQuerySchema,
  auditEventIdSchema,
  auditInput,
  auditPurposeInputSchema,
  auditQuerySchema,
} from '../../../project/src/audit/dto/admin-audit.dto.js';
import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../../project/src/auth/access-policy.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';

const actorId = '10000000-0000-4000-8000-000000000001';
const eventId = '20000000-0000-4000-8000-000000000002';
const requestId = '30000000-0000-4000-8000-000000000003';
const correlation = AuditCorrelation.fromResponse({
  getHeader: () => requestId,
});
const account = Object.assign(new UserEntity(), { id: actorId, roleId: 2 });
const staff = {
  kind: 'staff-session',
  sessionId: 'test-session',
  account,
} as const;
const purpose = { purpose: 'AUDIT_REVIEW' } as const;
const row: AuditLogEntity = {
  id: eventId,
  actorType: WorkflowActorType.USER,
  actorId,
  action: 'USER_PROFILE_UPDATED',
  entityType: 'user',
  entityId: actorId,
  eventCategory: null,
  eventVersion: null,
  beforeValue: null,
  afterValue: { changedFields: ['firstName'] },
  actorRef: 'private-fixture',
  reasonCode: 'SECURITY_RISK',
  purposeCode: null,
  ipAddress: '192.0.2.10',
  requestId: null,
  operationId: null,
  createdAt: new Date('2026-04-01T12:00:00Z'),
};

describe('Audit route policies', () => {
  it.each([
    ['listAuditEvents', 'audit.read', '/', 0],
    ['readAuditDetails', 'audit.details.read', ':eventId/details', 1],
  ] as const)(
    'configures %s with its independent Staff policy',
    (handler, code, path, method) => {
      const route = AdminAuditController.prototype[handler];
      expect(Reflect.getMetadata(PATH_METADATA, AdminAuditController)).toBe(
        'admin/audit-events',
      );
      expect(Reflect.getMetadata(PATH_METADATA, route)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, route)).toBe(method);
      expect(Reflect.getMetadata(HEADERS_METADATA, route)).toEqual([
        { name: 'Cache-Control', value: 'no-store' },
      ]);
      expect(new Reflector().get(AccessPolicy, route)).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.STAFF_PROTECTED,
        code,
        scopes: [PermissionScope.ALL],
      });
    },
  );
});

describe('Audit input validation', () => {
  it.each([
    [{}, { page: 1, limit: 20 }],
    [
      { page: '1', limit: '1' },
      { page: 1, limit: 1 },
    ],
    [
      { page: '1000', limit: '100', category: 'BUSINESS' },
      { page: 1000, limit: 100, category: 'BUSINESS' },
    ],
    [
      {
        actorId,
        category: 'SECURITY',
        action: 'A%_',
        entityType: 'some_type',
        entityId: 'abc.def',
      },
      {
        page: 1,
        limit: 20,
        actorId,
        category: 'SECURITY',
        action: 'A%_',
        entityType: 'some_type',
        entityId: 'abc.def',
      },
    ],
    [
      {
        action: 'a'.repeat(100),
        entityType: 'e'.repeat(100),
        entityId: 'a'.repeat(200),
      },
      {
        page: 1,
        limit: 20,
        action: 'a'.repeat(100),
        entityType: 'e'.repeat(100),
        entityId: 'a'.repeat(200),
      },
    ],
  ])('parses supported query inputs %j', (input, expected) => {
    expect(auditQuerySchema.parse(input)).toEqual(expected);
  });

  it.each([
    { page: '0' },
    { page: '1001' },
    { limit: '101' },
    { limit: '-1' },
    { page: '1.0' },
    { limit: '1e1' },
    { page: '0x01' },
    { page: '1\n' },
    { page: ['1', '2'] },
    { limit: null },
    { category: 'business' },
    { category: null },
    { actorId: 'bad' },
    { actorId: null },
    { action: 'a'.repeat(101) },
    { entityType: ' '.repeat(10) },
    { entityId: 'a'.repeat(201) },
    { action: 'a\u0000' },
    { action: null },
    { entityType: { nested: true } },
    { entityId: ['a'] },
    { before_value: 'private' },
    { actorRef: 'private' },
    { reasonCode: 'private' },
    { sort: 'action' },
    { from: null },
    { from: '2026-02-29T12:00:00Z' },
    { from: '2026-01-01T25:00:00Z' },
    { from: '2026-01-01T12:00:00' },
    { from: '2026-01-01T12:00Z' },
    { from: '2026-01-01T12:00:00+03:60' },
    { from: '2026-01-01T12:00:00.1234567Z' },
  ])(
    'rejects invalid or unapproved query input %j with a sanitized error',
    (input) => {
      expect(() =>
        auditInput(auditQuerySchema).transform(input, { type: 'query' }),
      ).toThrow(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: [],
        }),
      );
    },
  );

  it.each([
    null,
    [],
    {},
    { purpose: null },
    { purpose: 'CUSTOMER_SUPPORT' },
    { purpose: 'AUDIT_REVIEW', secret: 'private' },
  ])('rejects invalid detail bodies %j', (input) => {
    expect(auditPurposeInputSchema.safeParse(input).success).toBe(false);
  });

  it('accepts both detail purposes and only UUID targets or empty query strings', () => {
    expect(auditPurposeInputSchema.parse(purpose)).toEqual(purpose);
    expect(
      auditPurposeInputSchema.parse({ purpose: 'SECURITY_REVIEW' }),
    ).toEqual({ purpose: 'SECURITY_REVIEW' });
    expect(auditEventIdSchema.parse(eventId)).toBe(eventId);
    expect(auditEventIdSchema.safeParse('not a UUID').success).toBe(false);
    expect(auditDetailsQuerySchema.parse({})).toEqual({});
    expect(
      auditDetailsQuerySchema.safeParse({ purpose: 'AUDIT_REVIEW' }).success,
    ).toBe(false);
  });
});

describe('Audit queries', () => {
  const actorQuery = {
    select: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    getOne: vi.fn<() => Promise<UserEntity | null>>(),
  };
  const eventQuery = {
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    offset: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    getManyAndCount: vi.fn<() => Promise<[(typeof row)[], number]>>(),
    getOne: vi.fn<() => Promise<typeof row | null>>(),
  };
  const manager = {
    getRepository: vi.fn((entity) => ({
      createQueryBuilder: () =>
        entity === UserEntity ? actorQuery : eventQuery,
    })),
  } as unknown as EntityManager;
  const transaction = vi.fn(
    (_level: string, run: (manager: EntityManager) => Promise<unknown>) =>
      run(manager),
  );
  const roles = Object.create(RolesService.prototype) as RolesService;
  const lockPermission = vi.spyOn(roles, 'lockPermissionScope');
  const sessions = new StaffSessionRevalidator();
  const assertCurrent = vi.spyOn(sessions, 'assertCurrent');
  const audit = new AuditService();
  const append = vi.spyOn(audit, 'append');
  const service = new AdminAuditQueryService(
    { transaction } as unknown as DataSource,
    roles,
    sessions,
    audit,
  );
  const list = (input: object = {}) =>
    service.listAuditEvents(staff, auditQuerySchema.parse(input));
  const read = (
    authentication: AuthenticationContext | undefined = staff,
    id = eventId,
  ) => service.readAuditDetails(authentication, correlation, id, purpose);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-01T12:00:00Z'));
    actorQuery.getOne.mockResolvedValue(account);
    eventQuery.getOne.mockResolvedValue(row);
    eventQuery.getManyAndCount.mockResolvedValue([[row], 1]);
    lockPermission.mockResolvedValue(PermissionScope.ALL);
    assertCurrent.mockResolvedValue();
    append.mockResolvedValue();
  });

  afterEach(() => vi.useRealTimers());

  it('selects only approved metadata and uses matching exact predicates for page and total', async () => {
    const filters = {
      category: 'SECURITY',
      action: 'A%_',
      entityType: 'some_type',
      entityId: '42',
      actorId,
    };
    eventQuery.getManyAndCount.mockResolvedValueOnce([[row], 5]);
    expect(await list({ ...filters, page: '2', limit: '2' })).toEqual({
      items: [
        {
          id: eventId,
          action: row.action,
          category: null,
          eventVersion: null,
          actorType: 'USER',
          actorId,
          entityType: 'user',
          entityId: actorId,
          requestId: null,
          operationId: null,
          createdAt: '2026-04-01T12:00:00.000Z',
        },
      ],
      total: 5,
      page: 2,
      limit: 2,
      totalPages: 3,
    });
    expect(eventQuery.select).toHaveBeenCalledExactlyOnceWith([
      'event.id',
      'event.action',
      'event.eventCategory',
      'event.eventVersion',
      'event.actorType',
      'event.actorId',
      'event.entityType',
      'event.entityId',
      'event.requestId',
      'event.operationId',
      'event.createdAt',
    ]);
    expect(eventQuery.addSelect).not.toHaveBeenCalled();
    expect(eventQuery.andWhere.mock.calls).toEqual([
      ['event.eventCategory = :category', { category: filters.category }],
      ['event.action = :action', { action: filters.action }],
      ['event.entityType = :entityType', { entityType: filters.entityType }],
      ['event.entityId = :entityId', { entityId: filters.entityId }],
      ['event.actorId = :actorId', { actorId }],
    ]);
    expect(eventQuery.orderBy).toHaveBeenCalledWith('event.createdAt', 'DESC');
    expect(eventQuery.addOrderBy).toHaveBeenCalledWith('event.id', 'DESC');
    expect(eventQuery.offset).toHaveBeenCalledWith(2);
    expect(eventQuery.limit).toHaveBeenCalledWith(2);
    expect(eventQuery.getManyAndCount).toHaveBeenCalledTimes(1);
    expect(lockPermission).toHaveBeenCalledExactlyOnceWith(
      manager,
      account.roleId,
      'audit.read',
    );
    expect(append).not.toHaveBeenCalled();
  });

  it.each([
    [
      'UUIDv4',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ],
    [
      'uppercase UUIDv4',
      'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
      'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
    ],
    ['null', null, null],
    ['blank', '   ', null],
    ['legacy marker', 'legacy-marker', null],
    ['malformed UUID', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbz', null],
    ['UUIDv7', 'bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb', null],
    ['nil UUID', '00000000-0000-0000-0000-000000000000', null],
    ['max UUID', 'ffffffff-ffff-ffff-ffff-ffffffffffff', null],
    ['control character', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb\n', null],
    ['oversized value', 'x'.repeat(101), null],
    ['credential-like text', 'Bearer synthetic-credential-fixture', null],
  ] as const)(
    'projects a stored %s request ID consistently without mutating the row',
    async (_label, storedRequestId, expectedRequestId) => {
      const stored = Object.freeze({ ...row, requestId: storedRequestId });
      eventQuery.getManyAndCount.mockResolvedValueOnce([[stored], 1]);
      eventQuery.getOne.mockResolvedValueOnce(stored);

      const { items } = await list();
      const details = await read();
      expect(items).toEqual([details.event]);
      expect(details.event.requestId).toBe(expectedRequestId);
      expect(details.changes).toEqual([
        { field: 'changedFields', after: 'firstName' },
      ]);
      expect(stored.requestId).toBe(storedRequestId);
    },
  );

  it.each([
    [{}, '2026-04-01T12:00:00.000000Z', '2026-05-01T12:00:00.000000Z'],
    [
      { to: '2026-04-15T15:00:00.999999+03:00' },
      '2026-03-16T12:00:00.999999Z',
      '2026-04-15T12:00:00.999999Z',
    ],
    [
      { from: '2026-01-01T10:00:00-02:00' },
      '2026-01-01T12:00:00.000000Z',
      '2026-01-31T12:00:00.000000Z',
    ],
    [
      { from: '2026-04-25T12:00:00Z' },
      '2026-04-25T12:00:00.000000Z',
      '2026-05-01T12:00:00.000000Z',
    ],
    [
      { from: '2026-01-31T12:00:00Z', to: '2026-05-01T12:00:00Z' },
      '2026-01-31T12:00:00.000000Z',
      '2026-05-01T12:00:00.000000Z',
    ],
    [
      { from: '1969-12-31T23:59:59.999999Z', to: '1970-01-01T00:00:00Z' },
      '1969-12-31T23:59:59.999999Z',
      '1970-01-01T00:00:00.000000Z',
    ],
  ])(
    'uses one inclusive-start and exclusive-end window for %j',
    async (input, from, to) => {
      const now = vi.spyOn(Date, 'now');
      try {
        await list(input);
        expect(eventQuery.where).toHaveBeenCalledExactlyOnceWith(
          'event.createdAt >= :from AND event.createdAt < :to',
          { from, to },
        );
        expect(now).toHaveBeenCalledTimes(1);
      } finally {
        now.mockRestore();
      }
    },
  );

  it.each([
    { from: '2026-01-31T11:59:59.999999Z', to: '2026-05-01T12:00:00Z' },
    { from: '2026-04-20T00:00:00Z', to: '2026-04-19T00:00:00Z' },
    { from: '2026-04-20T00:00:00Z', to: '2026-04-20T00:00:00Z' },
    { from: '2026-05-01T12:00:00Z' },
    { from: '2026-05-02T00:00:00Z' },
    { to: '2026-05-01T12:00:00.000001Z' },
    { from: '2026-04-01T00:00:00Z', to: '2026-05-01T12:00:00.000001Z' },
    { to: '0001-01-01T00:00:00Z' },
  ])(
    'rejects invalid explicit or derived windows %j before querying Audit',
    async (input) => {
      await expect(list(input)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      expect(eventQuery.select).not.toHaveBeenCalled();
    },
  );

  it.each([0, 24])(
    'returns an empty out-of-range page with total %i',
    async (total) => {
      eventQuery.getManyAndCount.mockResolvedValueOnce([[], total]);
      expect(await list({ page: 1000 })).toEqual({
        items: [],
        total,
        page: 1000,
        limit: 20,
        totalPages: Math.ceil(total / 20),
      });
    },
  );

  it.each([
    null,
    PermissionScope.OWN,
    PermissionScope.TEAM,
    PermissionScope.ASSIGNED,
  ])(
    'rejects a missing or wrong grant scope %s before lookup',
    async (scope) => {
      lockPermission.mockResolvedValueOnce(scope);
      await expect(read()).rejects.toBeInstanceOf(ForbiddenException);
      expect(lockPermission).toHaveBeenCalledExactlyOnceWith(
        manager,
        account.roleId,
        'audit.details.read',
      );
      expect(assertCurrent).not.toHaveBeenCalled();
      expect(eventQuery.getOne).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    },
  );

  it.each(['inactive account', 'non-Admin role', 'role drift'])(
    'denies %s before the grant lookup',
    async () => {
      actorQuery.getOne.mockResolvedValueOnce(null);
      await expect(read()).rejects.toBeInstanceOf(ForbiddenException);
      expect(actorQuery.where).toHaveBeenCalledWith(
        'actor.id = :id AND actor.roleId = :roleId',
        { id: actorId, roleId: account.roleId },
      );
      expect(actorQuery.andWhere).toHaveBeenCalledWith(
        'actor.status = :status AND actor_role.code = :role',
        { status: UserStatus.ACTIVE, role: RoleCode.ADMIN },
      );
      expect(actorQuery.setLock).toHaveBeenCalledWith(
        'pessimistic_read',
        undefined,
        ['actor', 'actor_role'],
      );
      expect(lockPermission).not.toHaveBeenCalled();
      expect(eventQuery.getOne).not.toHaveBeenCalled();
    },
  );

  it.each([
    { kind: 'bearer-identity', identity: { clientId: 'customer-app' } },
    {
      kind: 'local-account',
      identity: { clientId: 'legacy-admin-app' },
      account,
    },
    {
      kind: 'staff-restricted',
      intent: AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED,
    },
    {
      kind: 'staff-restricted',
      intent: AuthenticationIntent.STAFF_MFA_RESTRICTED,
    },
    {
      kind: 'staff-restricted',
      intent: AuthenticationIntent.STAFF_RECOVERY_RESTRICTED,
    },
    { ...staff, sessionId: '' },
  ])('rejects unadmitted contexts %j before a transaction', async (context) => {
    await expect(read(context as AuthenticationContext)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not query events when the production Staff revalidator denies admission', async () => {
    const revalidator = new StaffSessionRevalidator();
    const readCurrent = vi.spyOn(revalidator, 'readCurrent');
    assertCurrent.mockImplementationOnce((manager, session) =>
      revalidator.assertCurrent(manager, session),
    );
    await expect(read()).rejects.toBeInstanceOf(ForbiddenException);
    expect(assertCurrent).toHaveBeenCalledExactlyOnceWith(manager, staff);
    expect(readCurrent).toHaveBeenCalledExactlyOnceWith(
      manager,
      staff.account.id,
      staff.sessionId,
    );
    expect(eventQuery.getOne).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('uses one manager to recheck the grant, revalidate Staff, read, and append typed Audit', async () => {
    expect(await read()).toMatchObject({
      event: { id: eventId },
      changes: [{ field: 'changedFields', after: 'firstName' }],
    });
    expect(transaction).toHaveBeenCalledWith(
      'READ COMMITTED',
      expect.any(Function),
    );
    expect(lockPermission).toHaveBeenCalledExactlyOnceWith(
      manager,
      account.roleId,
      'audit.details.read',
    );
    expect(assertCurrent).toHaveBeenCalledExactlyOnceWith(manager, staff);
    expect(eventQuery.where).toHaveBeenCalledExactlyOnceWith(
      'event.id = :eventId',
      { eventId },
    );
    expect(eventQuery.addSelect).toHaveBeenCalledExactlyOnceWith([
      'event.actorRef',
      'event.beforeValue',
      'event.afterValue',
      'event.purposeCode',
      'event.reasonCode',
    ]);
    expect(append.mock.calls[0][0]).toBe(manager);
    expect(lockPermission).toHaveBeenCalledBefore(assertCurrent);
    expect(assertCurrent).toHaveBeenCalledBefore(eventQuery.getOne);
    expect(eventQuery.getOne).toHaveBeenCalledBefore(append);
    expect(projectAuditEvent(append.mock.calls[0][1])).toEqual({
      actorId,
      actorRef: null,
      actorType: 'USER',
      requestId,
      operationId: null,
      entityType: 'audit_event',
      entityId: eventId,
      action: 'AUDIT_DETAILS_DISCLOSED',
      eventVersion: 1,
      eventCategory: 'SECURITY',
      reasonCode: null,
      purposeCode: 'AUDIT_DETAIL_READ',
      beforeValue: null,
      afterValue: purpose,
    });
  });

  it('audits each repeated read and a disclosure event creates only one more row', async () => {
    const first = await read();
    expect(await read()).toEqual(first);
    const disclosureId = '10000000-0000-4000-8000-000000000005';
    eventQuery.getOne.mockResolvedValueOnce({
      ...row,
      ...projectAuditEvent(append.mock.calls[0][1]),
      id: disclosureId,
    });
    expect(await read(staff, disclosureId)).toMatchObject({
      purposeCode: 'AUDIT_REVIEW',
    });
    expect(lockPermission).toHaveBeenCalledTimes(3);
    expect(eventQuery.getOne).toHaveBeenCalledTimes(3);
    expect(append).toHaveBeenCalledTimes(3);
    expect(append.mock.calls[2][1].entityId).toBe(disclosureId);
  });

  it('returns a missing-resource error without appending', async () => {
    eventQuery.getOne.mockResolvedValueOnce(null);
    await expect(read()).rejects.toMatchObject({ status: 404 });
    expect(append).not.toHaveBeenCalled();
  });

  it('propagates Audit insertion failure', async () => {
    append.mockRejectedValueOnce(new Error('Audit insert failed'));
    await expect(read()).rejects.toThrow('Audit insert failed');
  });

  it('withholds a target when preparing the metadata projection fails', async () => {
    eventQuery.getOne.mockResolvedValueOnce({
      ...row,
      createdAt: new Date(NaN),
    });
    await expect(read()).rejects.toThrow(RangeError);
    expect(append).not.toHaveBeenCalled();
  });

  it('keeps a prepared result pending and propagates commit failure', async () => {
    let failCommit!: (error: Error) => void;
    const commit = new Promise<void>((_resolve, reject) => {
      failCommit = reject;
    });
    let markPrepared!: () => void;
    const prepared = new Promise<void>((resolve) => {
      markPrepared = resolve;
    });
    transaction.mockImplementationOnce(async (_level, run) => {
      const value = await run(manager);
      markPrepared();
      await commit;
      return value;
    });
    const received = vi.fn();
    const result = read().then(received);
    await prepared;
    expect(append).toHaveBeenCalledTimes(1);
    expect(received).not.toHaveBeenCalled();
    const assertion = expect(result).rejects.toThrow('Commit failed');
    failCommit(new Error('Commit failed'));
    await assertion;
    expect(received).not.toHaveBeenCalled();
  });
});
