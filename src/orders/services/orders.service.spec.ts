import { HttpStatus } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import type { RolesService } from '../../roles/roles.service.js';
import { UserStatus } from '../../users/user-status.enum.js';
import type { UsersService } from '../../users/users.service.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import type { OrderCatalogPort } from './order-catalog.port.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../idempotency/idempotency-key.entity.js';
import { OrdersService } from './orders.service.js';

const REQUEST_ID = '00000000-0000-4000-8000-000000000099';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const ORDER = '00000000-0000-4000-8000-000000000002';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const customer = {
  id: CUSTOMER,
  roleId: 5,
  role: { code: RoleCode.CUSTOMER },
  status: UserStatus.ACTIVE,
};
const saved = {
  id: ORDER,
  customerId: CUSTOMER,
  orderNumber: 'ORD-000007',
  serviceId: 3,
  packageId: null,
  status: OrderStatus.DRAFT,
  version: 1,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
  internalNotes: 'not for the client',
};

function setup() {
  const repository = {
    findOne: vi.fn(),
    insert: vi.fn().mockResolvedValue({ identifiers: [{ id: ORDER }] }),
    findAndCount: vi.fn().mockResolvedValue([[saved], 11]),
  };
  const transactionRepository = {
    ...repository,
    findOne: vi.fn(),
  };
  const manager = {
    queryRunner: { isTransactionActive: true },
    getRepository: vi.fn().mockReturnValue(transactionRepository),
    query: vi.fn().mockResolvedValue([{ value: '7' }]),
  };
  const dataSource = {
    getRepository: vi.fn().mockReturnValue(repository),
    transaction: vi.fn(
      async (work: (value: typeof manager) => Promise<unknown>) =>
        work(manager),
    ),
  };
  const users = { findByAuth0Id: vi.fn().mockResolvedValue(customer) };
  const roles = {
    getPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
    lockPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
  };
  const catalog = {
    resolveDraftPolicy: vi.fn(),
    reviewPackageEligibility: vi.fn(),
    assertServiceCanStartDraft: vi.fn().mockResolvedValue(undefined),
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
    catalog satisfies OrderCatalogPort,
    {
      resolveOwnedCoveredAddress: vi.fn(),
      projectDraftAddressSnapshot: vi.fn(),
    },
    { assertNoProtectedReferences: vi.fn() },
    audit,
    idempotency,
  );
  return {
    service,
    audit,
    repository,
    transactionRepository,
    manager,
    dataSource,
    users,
    roles,
    catalog,
  };
}

function uniqueViolation(constraint: string): QueryFailedError {
  return new QueryFailedError(
    'INSERT INTO orders (...) VALUES (...)',
    [],
    Object.assign(new Error('duplicate key'), { code: '23505', constraint }),
  );
}

describe('OrdersService draft creation and customer reads', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('creates a DRAFT under the authenticated owner in the transaction', async () => {
    ctx.transactionRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(saved);
    const result = await ctx.service.createDraft(
      identity,
      { serviceId: 3 },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.users.findByAuth0Id).toHaveBeenCalledWith(identity.auth0Id);
    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(
      5,
      'orders.create',
    );
    expect(ctx.manager.getRepository).toHaveBeenCalledWith(OrderEntity);
    expect(ctx.catalog.assertServiceCanStartDraft).toHaveBeenCalledWith(
      3,
      ctx.manager,
    );
    expect(ctx.manager.query).toHaveBeenCalledWith(
      expect.stringContaining('nextval'),
    );
    expect(ctx.transactionRepository.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER,
        createdBy: CUSTOMER,
        serviceId: 3,
        orderNumber: 'ORD-000007',
        status: OrderStatus.DRAFT,
        version: 1,
      }),
    );
    expect(result).toMatchObject({
      created: true,
      order: { id: ORDER, version: 1 },
    });
    expect(result.order).not.toHaveProperty('internalNotes');
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'DRAFT_CREATED',
        actorId: CUSTOMER,
        requestId: REQUEST_ID,
        before: null,
        after: {
          id: ORDER,
          orderNumber: saved.orderNumber,
          serviceId: 3,
          packageId: null,
          status: OrderStatus.DRAFT,
          version: 1,
        },
      },
      ctx.manager,
    );
    expect(
      ctx.audit.appendDraftAudit.mock.invocationCallOrder[0],
    ).toBeGreaterThan(
      ctx.transactionRepository.insert.mock.invocationCallOrder[0]!,
    );
  });

  it('returns an existing draft unchanged and does not allocate another number', async () => {
    ctx.transactionRepository.findOne.mockResolvedValue(saved);
    expect(
      await ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).toMatchObject({
      created: false,
      order: { id: ORDER },
    });
    expect(ctx.transactionRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId: CUSTOMER,
          serviceId: 3,
          status: OrderStatus.DRAFT,
        },
      }),
    );
    expect(ctx.catalog.assertServiceCanStartDraft).not.toHaveBeenCalled();
    expect(ctx.manager.query).not.toHaveBeenCalled();
    expect(ctx.transactionRepository.insert).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('propagates audit failure instead of reporting a created draft', async () => {
    ctx.transactionRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(saved);
    const failure = new Error('audit unavailable');
    ctx.audit.appendDraftAudit.mockRejectedValueOnce(failure);
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(failure);
    expect(ctx.transactionRepository.insert).toHaveBeenCalledTimes(1);
  });

  it('prevents new drafts when Catalog refuses the service', async () => {
    ctx.transactionRepository.findOne.mockResolvedValue(null);
    const rejected = new BusinessException(
      'SERVICE_INACTIVE',
      'Service is inactive',
      HttpStatus.CONFLICT,
    );
    ctx.catalog.assertServiceCanStartDraft.mockRejectedValue(rejected);
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(rejected);
    expect(ctx.transactionRepository.insert).not.toHaveBeenCalled();
    expect(ctx.manager.query).not.toHaveBeenCalled();
  });

  it('only recovers the exact draft uniqueness conflict after rollback', async () => {
    ctx.dataSource.transaction.mockRejectedValueOnce(
      uniqueViolation('UQ_orders_customer_service_draft'),
    );
    ctx.transactionRepository.findOne.mockResolvedValueOnce(saved);
    expect(
      await ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).toMatchObject({
      created: false,
      order: { id: ORDER },
    });
    expect(ctx.transactionRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId: CUSTOMER,
          serviceId: 3,
          status: OrderStatus.DRAFT,
        },
      }),
    );

    ctx.dataSource.transaction.mockRejectedValueOnce(
      uniqueViolation('UQ_orders_customer_service_draft'),
    );
    ctx.transactionRepository.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });

    const unrelated = uniqueViolation('UQ_orders_order_number');
    ctx.dataSource.transaction.mockRejectedValueOnce(unrelated);
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(unrelated);
  });

  it('rejects inactive users and missing OWN grants before accessing orders', async () => {
    ctx.users.findByAuth0Id.mockResolvedValueOnce({
      ...customer,
      status: UserStatus.SUSPENDED,
    });
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    ctx.roles.getPermissionScope.mockResolvedValueOnce(null);
    await expect(
      ctx.service.createDraft(
        identity,
        { serviceId: 3 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('scopes read by order ID and customer; returns the same 404 for absent or foreign orders', async () => {
    ctx.repository.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.service.getOrderSummary(identity, ORDER),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect(ctx.repository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, customerId: CUSTOMER },
      }),
    );
    ctx.repository.findOne.mockResolvedValueOnce(saved);
    expect(await ctx.service.findDraftForService(identity, 3)).toMatchObject({
      id: ORDER,
    });
    expect(ctx.repository.findOne).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          customerId: CUSTOMER,
          serviceId: 3,
          status: OrderStatus.DRAFT,
        },
      }),
    );
  });

  it('authorizes quote-history reads with quotes.read OWN rather than quotes.request', async () => {
    ctx.repository.findOne.mockResolvedValue({
      id: ORDER,
      customerId: CUSTOMER,
    });

    await expect(
      ctx.service.getOwnedQuoteOrderReference(
        identity,
        ORDER,
        P.QUOTES_READ.code,
      ),
    ).resolves.toEqual({ orderId: ORDER, customerId: CUSTOMER });

    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(
      5,
      P.QUOTES_READ.code,
    );
    expect(ctx.repository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, customerId: CUSTOMER },
        select: { id: true, customerId: true },
      }),
    );
  });

  it('locks an awaiting-approval order under quotes.reject OWN before quote rejection', async () => {
    ctx.manager.queryRunner = { isTransactionActive: true };
    ctx.transactionRepository.findOne.mockResolvedValue({
      ...saved,
      status: OrderStatus.AWAITING_APPROVAL,
      version: 6,
      acceptedQuoteId: null,
    });

    await expect(
      ctx.service.lockOwnedQuoteOrderForReject(
        identity,
        ORDER,
        6,
        ctx.manager as unknown as EntityManager,
      ),
    ).resolves.toEqual({
      orderId: ORDER,
      customerId: CUSTOMER,
      version: 6,
      status: OrderStatus.AWAITING_APPROVAL,
    });

    expect(ctx.roles.lockPermissionScope).toHaveBeenCalledWith(
      ctx.manager,
      5,
      P.QUOTES_REJECT.code,
    );
    expect(ctx.transactionRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, customerId: CUSTOMER },
        lock: { mode: 'pessimistic_write' },
      }),
    );
  });

  it('does not allow quote rejection after the order leaves AWAITING_APPROVAL', async () => {
    ctx.manager.queryRunner = { isTransactionActive: true };
    ctx.transactionRepository.findOne.mockResolvedValue({
      ...saved,
      status: OrderStatus.DRAFT,
      version: 1,
      acceptedQuoteId: null,
    });

    await expect(
      ctx.service.lockOwnedQuoteOrderForReject(
        identity,
        ORDER,
        1,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({
      code: 'QUOTE_ORDER_NOT_AWAITING_APPROVAL',
    });
  });

  it('filters and paginates My Orders inside the database under the same owner', async () => {
    const result = await ctx.service.listOrders(identity, {
      page: 2,
      limit: 10,
      serviceId: 3,
      status: OrderStatus.DRAFT,
    });
    expect(ctx.repository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId: CUSTOMER,
          serviceId: 3,
          status: OrderStatus.DRAFT,
        },
        skip: 10,
        take: 10,
        order: { createdAt: 'DESC', id: 'DESC' },
      }),
    );
    expect(result).toMatchObject({
      total: 11,
      totalPages: 2,
      page: 2,
      limit: 10,
    });
    expect(result.items[0]).not.toHaveProperty('internalNotes');
  });
});
