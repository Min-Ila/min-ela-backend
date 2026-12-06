import { QueryFailedError } from 'typeorm';
import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { PermissionRegistry } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import type { RolesService } from '../../roles/roles.service.js';
import { UserStatus } from '../../users/user-status.enum.js';
import type { UsersService } from '../../users/users.service.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { ORDER_DRAFT_DELETE_PERMISSION } from './order-draft-deletion.port.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../idempotency/idempotency-key.entity.js';
import { OrdersService } from './orders.service.js';

const REQUEST_ID = '00000000-0000-4000-8000-000000000099';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const OLD = '00000000-0000-4000-8000-000000000002';
const NEW = '00000000-0000-4000-8000-000000000003';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const expected = { expectedVersion: 4 };
const now = new Date('2026-12-01T10:00:00Z');

function setup() {
  const order = {
    id: OLD,
    customerId: CUSTOMER,
    orderNumber: 'ORD-000007',
    serviceId: 3,
    packageId: 2,
    status: OrderStatus.DRAFT,
    version: 4,
    createdAt: now,
    updatedAt: now,
    acceptedQuoteId: null,
    warehouseId: null,
    confirmedAt: null,
    completedAt: null,
    closedAt: null,
    cancelledAt: null,
    storageCompletedAt: null,
    storageCompletedBy: null,
    customerNotes: 'private draft notes',
    requestConfig: { schema_version: 1, extraComponentCodes: ['PACKING'] },
  };
  const replacement = {
    ...order,
    id: NEW,
    orderNumber: 'ORD-000008',
    version: 1,
    packageId: null,
    customerNotes: null,
    requestConfig: { schema_version: 1 },
  };
  const orders = {
    findOne: vi
      .fn()
      .mockResolvedValueOnce(order)
      .mockResolvedValue(replacement),
    delete: vi.fn().mockResolvedValue({ affected: 1 }),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: NEW }] }),
  };
  const child = () => ({ delete: vi.fn().mockResolvedValue({ affected: 1 }) });
  const children = [child(), child(), child(), child()];
  const history = { existsBy: vi.fn().mockResolvedValue(false) };
  const repositories = new Map<unknown, unknown>([
    [OrderEntity, orders],
    [OrderStopEntity, children[0]],
    [OrderBoxDetailsEntity, children[1]],
    [OrderPropertyDetailsEntity, children[2]],
    [OrderTransportDetailsEntity, children[3]],
    [OrderStatusHistoryEntity, history],
  ]);
  const manager = {
    getRepository: vi.fn((entity: unknown) => repositories.get(entity)),
    query: vi.fn().mockResolvedValue([{ value: '8' }]),
  };
  const dataSource = {
    transaction: vi.fn(
      async (work: (value: typeof manager) => Promise<unknown>) =>
        work(manager),
    ),
  };
  const users = {
    findByAuth0Id: vi.fn().mockResolvedValue({
      id: CUSTOMER,
      roleId: 5,
      role: { code: RoleCode.CUSTOMER },
      status: UserStatus.ACTIVE,
    }),
  };
  const roles = {
    getPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
  };
  const catalog = {
    resolveDraftPolicy: vi.fn(),
    reviewPackageEligibility: vi.fn(),
    assertServiceCanStartDraft: vi.fn().mockResolvedValue(undefined),
  };
  const protection = {
    assertNoProtectedReferences: vi.fn().mockResolvedValue(undefined),
  };
  const audit = { appendDraftAudit: vi.fn().mockResolvedValue(undefined) };
  const idempotency = new IdempotencyService();
  vi.spyOn(idempotency, 'begin').mockImplementation(
    async (_manager, request) =>
      ({
        id: 'request',
        requestHash: request.requestHash,
        status: IdempotencyStatus.IN_PROGRESS,
      }) as IdempotencyKeyEntity,
  );
  vi.spyOn(idempotency, 'complete').mockResolvedValue(undefined);
  const service = new OrdersService(
    dataSource as unknown as DataSource,
    users as unknown as UsersService,
    roles as unknown as RolesService,
    catalog,
    {
      resolveOwnedCoveredAddress: vi.fn(),
      projectDraftAddressSnapshot: vi.fn(),
    },
    protection,
    audit,
    idempotency,
  );
  return {
    order,
    orders,
    children,
    history,
    manager,
    dataSource,
    roles,
    catalog,
    protection,
    audit,
    service,
  };
}

describe('Draft discard and restart', () => {
  it('requires the delete permission and also create OWN for a restart', async () => {
    const discard = setup();
    discard.roles.getPermissionScope.mockResolvedValue(null);
    await expect(
      discard.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    expect(discard.roles.getPermissionScope).toHaveBeenCalledWith(
      5,
      ORDER_DRAFT_DELETE_PERMISSION,
    );
    expect(discard.dataSource.transaction).not.toHaveBeenCalled();

    const restart = setup();
    restart.roles.getPermissionScope
      .mockResolvedValueOnce(PermissionScope.OWN)
      .mockResolvedValueOnce(null);
    await expect(
      restart.service.restartDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    expect(restart.roles.getPermissionScope).toHaveBeenNthCalledWith(
      1,
      5,
      ORDER_DRAFT_DELETE_PERMISSION,
    );
    expect(restart.roles.getPermissionScope).toHaveBeenNthCalledWith(
      2,
      5,
      PermissionRegistry.ORDERS_CREATE.code,
    );
    expect(restart.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects absent/foreign, non-DRAFT and stale-version orders before any deletion', async () => {
    for (const scenario of ['absent', 'confirmed', 'stale']) {
      const ctx = setup();
      ctx.orders.findOne
        .mockReset()
        .mockResolvedValue(
          scenario === 'absent'
            ? null
            : scenario === 'confirmed'
              ? { ...ctx.order, status: OrderStatus.CONFIRMED }
              : { ...ctx.order, version: 5 },
        );
      await expect(
        ctx.service.deleteDraft(
          identity,
          OLD,
          expected,
          REQUEST_ID,
          'draft-test-key',
        ),
      ).rejects.toMatchObject({
        code:
          scenario === 'absent'
            ? 'ORDER_NOT_FOUND'
            : scenario === 'confirmed'
              ? 'ORDER_NOT_DRAFT'
              : 'ORDER_VERSION_CONFLICT',
      });
      expect(ctx.orders.findOne).toHaveBeenCalledWith({
        where: { id: OLD, customerId: CUSTOMER },
        lock: { mode: 'pessimistic_write' },
      });
      expect(ctx.protection.assertNoProtectedReferences).not.toHaveBeenCalled();
      expect(ctx.orders.delete).not.toHaveBeenCalled();
      ctx.children.forEach((repo) =>
        expect(repo.delete).not.toHaveBeenCalled(),
      );
    }
  });

  it('checks lifecycle evidence, status history and external protected references before deleting', async () => {
    const lifecycle = setup();
    lifecycle.orders.findOne
      .mockReset()
      .mockResolvedValue({ ...lifecycle.order, acceptedQuoteId: NEW });
    await expect(
      lifecycle.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_HAS_PROTECTED_REFERENCES' });
    expect(lifecycle.orders.delete).not.toHaveBeenCalled();

    const historic = setup();
    historic.history.existsBy.mockResolvedValue(true);
    await expect(
      historic.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_HAS_PROTECTED_REFERENCES' });
    expect(
      historic.protection.assertNoProtectedReferences,
    ).not.toHaveBeenCalled();
    expect(historic.orders.delete).not.toHaveBeenCalled();

    const external = setup();
    const protectedReference = new Error('protected reference');
    external.protection.assertNoProtectedReferences.mockRejectedValue(
      protectedReference,
    );
    await expect(
      external.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(protectedReference);
    expect(external.orders.delete).not.toHaveBeenCalled();
    external.children.forEach((repo) =>
      expect(repo.delete).not.toHaveBeenCalled(),
    );
    expect(external.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('discards only owned draft rows and writes redacted audit without requiring an active service', async () => {
    const ctx = setup();
    await expect(
      ctx.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).resolves.toBeUndefined();
    expect(ctx.dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(ctx.history.existsBy).toHaveBeenCalledWith({ orderId: OLD });
    expect(ctx.protection.assertNoProtectedReferences).toHaveBeenCalledWith(
      OLD,
      ctx.manager,
    );
    const parentDelete = ctx.orders.delete.mock.invocationCallOrder[0]!;
    ctx.children.forEach((repo) => {
      expect(repo.delete).toHaveBeenCalledExactlyOnceWith({ orderId: OLD });
      expect(repo.delete.mock.invocationCallOrder[0]).toBeLessThan(
        parentDelete,
      );
    });
    expect(ctx.orders.delete).toHaveBeenCalledExactlyOnceWith({
      id: OLD,
      customerId: CUSTOMER,
      status: OrderStatus.DRAFT,
      version: 4,
    });
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'DRAFT_DELETED',
        actorId: CUSTOMER,
        requestId: REQUEST_ID,
        before: {
          id: OLD,
          orderNumber: 'ORD-000007',
          serviceId: 3,
          packageId: 2,
          status: OrderStatus.DRAFT,
          version: 4,
        },
        after: null,
      },
      ctx.manager,
    );
    expect(
      ctx.audit.appendDraftAudit.mock.invocationCallOrder[0],
    ).toBeGreaterThan(parentDelete);
    expect(ctx.catalog.assertServiceCanStartDraft).not.toHaveBeenCalled();
    expect(ctx.orders.insert).not.toHaveBeenCalled();
  });

  it('refuses restart when the service can no longer begin a draft', async () => {
    const ctx = setup();
    const inactive = new Error('service inactive');
    ctx.catalog.assertServiceCanStartDraft.mockRejectedValue(inactive);
    await expect(
      ctx.service.restartDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(inactive);
    expect(ctx.catalog.assertServiceCanStartDraft).toHaveBeenCalledWith(
      3,
      ctx.manager,
    );
    expect(ctx.orders.delete).not.toHaveBeenCalled();
    expect(ctx.orders.insert).not.toHaveBeenCalled();
  });

  it('restarts with a fresh ID, number and config, in the same transaction', async () => {
    const ctx = setup();
    const result = await ctx.service.restartDraft(
      identity,
      OLD,
      expected,
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(ctx.orders.insert).toHaveBeenCalledExactlyOnceWith({
      orderNumber: 'ORD-000008',
      customerId: CUSTOMER,
      createdBy: CUSTOMER,
      serviceId: 3,
      status: OrderStatus.DRAFT,
      packageId: null,
      version: 1,
      requestConfig: { schema_version: 1 },
    });
    expect(ctx.orders.insert.mock.invocationCallOrder[0]).toBeGreaterThan(
      ctx.orders.delete.mock.invocationCallOrder[0]!,
    );
    expect(ctx.orders.delete.mock.invocationCallOrder[0]).toBeGreaterThan(
      ctx.catalog.assertServiceCanStartDraft.mock.invocationCallOrder[0]!,
    );
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'DRAFT_RESTARTED',
        actorId: CUSTOMER,
        requestId: REQUEST_ID,
        before: {
          id: OLD,
          orderNumber: 'ORD-000007',
          serviceId: 3,
          packageId: 2,
          status: OrderStatus.DRAFT,
          version: 4,
        },
        after: {
          id: NEW,
          orderNumber: 'ORD-000008',
          serviceId: 3,
          packageId: null,
          status: OrderStatus.DRAFT,
          version: 1,
        },
      },
      ctx.manager,
    );
    expect(result).toEqual({
      id: NEW,
      orderNumber: 'ORD-000008',
      serviceId: 3,
      packageId: null,
      status: OrderStatus.DRAFT,
      version: 1,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  });

  it('propagates insertion and audit failures to the transaction boundary instead of reporting success', async () => {
    const insertFailure = setup();
    const unavailable = new Error('database unavailable');
    insertFailure.orders.insert.mockRejectedValue(unavailable);
    await expect(
      insertFailure.service.restartDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(unavailable);
    expect(insertFailure.orders.delete).toHaveBeenCalledTimes(1);
    expect(insertFailure.audit.appendDraftAudit).not.toHaveBeenCalled();

    const auditFailure = setup();
    auditFailure.audit.appendDraftAudit.mockRejectedValue(unavailable);
    await expect(
      auditFailure.service.restartDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(unavailable);
    expect(auditFailure.orders.insert).toHaveBeenCalledTimes(1);
    expect(auditFailure.dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('maps FK and conditional-delete conflicts safely and never returns an unrelated restart draft', async () => {
    const fk = setup();
    fk.orders.delete.mockRejectedValue(
      new QueryFailedError(
        'DELETE',
        [],
        Object.assign(new Error('private FK details'), { code: '23503' }),
      ),
    );
    await expect(
      fk.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_HAS_PROTECTED_REFERENCES' });
    expect(fk.audit.appendDraftAudit).not.toHaveBeenCalled();

    const cas = setup();
    cas.orders.delete.mockResolvedValue({ affected: 0 });
    await expect(
      cas.service.deleteDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
    expect(cas.audit.appendDraftAudit).not.toHaveBeenCalled();

    const duplicate = setup();
    duplicate.orders.insert.mockRejectedValue(
      new QueryFailedError(
        'INSERT',
        [],
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'UQ_orders_customer_service_draft',
        }),
      ),
    );
    await expect(
      duplicate.service.restartDraft(
        identity,
        OLD,
        expected,
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect(duplicate.audit.appendDraftAudit).not.toHaveBeenCalled();
    expect(duplicate.orders.findOne).toHaveBeenCalledTimes(1);
  });
});
