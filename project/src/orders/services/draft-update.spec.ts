import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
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
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import type { OrderDraftPolicy } from './order-catalog.port.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../idempotency/idempotency-key.entity.js';
import { OrdersService } from './orders.service.js';

const REQUEST_ID = '00000000-0000-4000-8000-000000000099';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const ORDER = '00000000-0000-4000-8000-000000000002';
const ADDRESS = '00000000-0000-4000-8000-000000000003';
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
  firstName: 'Nour',
  lastName: 'Customer',
  phone: '+963912345678',
};
const now = new Date('2026-12-01T10:00:00Z');
const delivery = {
  startAt: '2026-12-10T08:00:00.000Z',
  endAt: '2026-12-10T10:00:00.000Z',
};
const moving = {
  startAt: '2026-12-10T10:00:00.000Z',
  endAt: '2026-12-10T12:00:00.000Z',
};
const snapshot = { schema_version: 1, testAddress: 'server-owned snapshot' };

function setup(
  kind: OrderDraftPolicy['kind'] = 'BOX_RENTAL',
  demoEnabled = false,
) {
  const order = {
    id: ORDER,
    orderNumber: 'ORD-000007',
    customerId: CUSTOMER,
    serviceId: 3,
    packageId: null,
    status: OrderStatus.DRAFT,
    version: 1,
    requestConfig: { schema_version: 1 },
    customerNotes: null,
    createdAt: now,
    updatedAt: now,
  };
  const query = {
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    setParameter: vi.fn().mockReturnThis(),
    execute: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const orders = {
    findOne: vi.fn().mockResolvedValue(order),
    findOneBy: vi.fn().mockResolvedValue({ ...order, version: 2 }),
    createQueryBuilder: vi.fn().mockReturnValue(query),
  };
  const stops = {
    find: vi.fn().mockResolvedValue([]),
    create: vi.fn((value: unknown) => value),
    save: vi.fn().mockResolvedValue([]),
  };
  const details = () => ({
    findOneBy: vi.fn().mockResolvedValue(null),
    save: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({ affected: 1 }),
  });
  const boxes = details();
  const property = details();
  const transport = details();
  const repositories = new Map<unknown, unknown>([
    [OrderEntity, orders],
    [OrderStopEntity, stops],
    [OrderBoxDetailsEntity, boxes],
    [OrderPropertyDetailsEntity, property],
    [OrderTransportDetailsEntity, transport],
  ]);
  const manager = {
    getRepository: vi.fn((entity: unknown) => repositories.get(entity)),
  };
  const dataSource = {
    transaction: vi.fn(
      async (work: (value: typeof manager) => Promise<unknown>) =>
        work(manager),
    ),
  };
  const users = { findByAuth0Id: vi.fn().mockResolvedValue(customer) };
  const roles = {
    getPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
  };
  const catalog = {
    assertServiceCanStartDraft: vi.fn(),
    resolveDraftPolicy: vi
      .fn()
      .mockResolvedValue({ kind, serviceActive: true, packageActive: null }),
    reviewPackageEligibility: vi.fn().mockResolvedValue([]),
  };
  const geography = {
    projectDraftAddressSnapshot: vi.fn(),
    resolveOwnedCoveredAddress: vi
      .fn()
      .mockResolvedValue({ addressId: ADDRESS, snapshot }),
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
    geography,
    { assertNoProtectedReferences: vi.fn() },
    audit,
    idempotency,
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: demoEnabled }),
    ),
  );
  return {
    order,
    orders,
    query,
    stops,
    boxes,
    property,
    transport,
    manager,
    catalog,
    geography,
    roles,
    service,
    audit,
  };
}

describe('Draft aggregate update', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('scopes the parent lock by owner and refuses non-drafts or stale versions before writes', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 4,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect(ctx.orders.findOne).toHaveBeenCalledWith({
      where: { id: ORDER, customerId: CUSTOMER },
      lock: { mode: 'pessimistic_write' },
    });
    ctx.orders.findOne.mockResolvedValueOnce({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
    });
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 4,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_DRAFT' });
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 2,
          boxQuantity: 4,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(
      5,
      'orders.update',
    );
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
    expect(ctx.query.execute).not.toHaveBeenCalled();
  });

  it.each(['BOX_RENTAL', 'BOX_RENTAL_MOVING'] as const)(
    'stores verified calculator inputs but preserves the explicitly chosen count for %s',
    async (kind) => {
      const ctx = setup(kind, true);
      ctx.roles.getPermissionScope
        .mockResolvedValueOnce(PermissionScope.OWN)
        .mockResolvedValueOnce(PermissionScope.ALL);
      const result = await ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 20,
          boxCalculator: {
            propertyType: 'HOME',
            roomsCount: 3,
            density: 'medium',
          },
        },
        REQUEST_ID,
        'calculator-test-key',
      );
      expect(result).toMatchObject({ changed: true, order: { version: 2 } });
      expect(ctx.boxes.save).toHaveBeenCalledWith({
        orderId: ORDER,
        quantity: 20,
      });
      const [, stored] = ctx.query.setParameter.mock.calls.find(
        ([key]) => key === 'draftConfig',
      )!;
      expect(JSON.parse(stored)).toEqual({
        schema_version: 1,
        boxCalculator: {
          propertyType: 'HOME',
          roomsCount: 3,
          density: 'medium',
          formulaVersion: 'box-count-v2',
          estimatedQuantity: 14,
          selectedQuantity: 20,
        },
      });
      expect(ctx.audit.appendDraftAudit).toHaveBeenCalledOnce();
    },
  );

  it.each([
    {
      areaM2: 100,
      density: 'medium',
      formulaVersion: 'box-count-v1',
      estimatedQuantity: 16,
      selectedQuantity: 20,
    },
    {
      propertyType: 'HOME',
      roomsCount: 3,
      density: 'medium',
      formulaVersion: 'box-count-v2',
      estimatedQuantity: 14,
      selectedQuantity: 20,
    },
  ])(
    'retains the historical estimate when the customer manually changes the selected quantity and allows clearing the calculator (%o)',
    async (saved) => {
      const ctx = setup();
      Object.assign(ctx.order.requestConfig, { boxCalculator: saved });
      ctx.boxes.findOneBy.mockResolvedValue({ quantity: 20 });
      await ctx.service.updateDraft(
        identity,
        ORDER,
        { expectedVersion: 1, boxQuantity: 8 },
        REQUEST_ID,
        'calculator-test-key',
      );
      expect(
        JSON.parse(
          ctx.query.setParameter.mock.calls.find(
            ([key]) => key === 'draftConfig',
          )![1],
        ),
      ).toEqual({
        schema_version: 1,
        boxCalculator: { ...saved, selectedQuantity: 8 },
      });
      await ctx.service.updateDraft(
        identity,
        ORDER,
        { expectedVersion: 1, boxCalculator: null },
        REQUEST_ID,
        'calculator-test-clear-key',
      );
      expect(ctx.query.setParameter).toHaveBeenLastCalledWith(
        'draftConfig',
        JSON.stringify({ schema_version: 1 }),
      );
      expect(ctx.boxes.save).toHaveBeenCalledTimes(1);
    },
  );

  it('requires authorization, explicit selection and an eligible service; no writes on rejection', async () => {
    const patch = {
      expectedVersion: 1,
      boxQuantity: 20,
      boxCalculator: {
        propertyType: 'HOME' as const,
        roomsCount: 3,
        density: 'medium' as const,
      },
    };
    const disabled = setup();
    await expect(
      disabled.service.updateDraft(
        identity,
        ORDER,
        patch,
        REQUEST_ID,
        'calculator-test-key',
      ),
    ).rejects.toMatchObject({ code: 'BOX_CALCULATOR_UNAVAILABLE' });
    const denied = setup('BOX_RENTAL', true);
    await expect(
      denied.service.updateDraft(
        identity,
        ORDER,
        patch,
        REQUEST_ID,
        'calculator-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    const missing = setup('BOX_RENTAL', true);
    missing.roles.getPermissionScope
      .mockResolvedValueOnce(PermissionScope.OWN)
      .mockResolvedValueOnce(PermissionScope.ALL);
    await expect(
      missing.service.updateDraft(
        identity,
        ORDER,
        { expectedVersion: 1, boxCalculator: patch.boxCalculator },
        REQUEST_ID,
        'calculator-test-key',
      ),
    ).rejects.toMatchObject({ code: 'BOX_CALCULATOR_SELECTION_REQUIRED' });
    const unsupported = setup('FURNITURE_MOVING', true);
    unsupported.roles.getPermissionScope
      .mockResolvedValueOnce(PermissionScope.OWN)
      .mockResolvedValueOnce(PermissionScope.ALL);
    await expect(
      unsupported.service.updateDraft(
        identity,
        ORDER,
        patch,
        REQUEST_ID,
        'calculator-test-key',
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_VALIDATION_FAILED' });
    for (const ctx of [disabled, denied, missing, unsupported]) {
      expect(ctx.query.execute).not.toHaveBeenCalled();
      expect(ctx.boxes.save).not.toHaveBeenCalled();
    }
  });

  it('writes a valid incomplete step using CAS and stores a pending phase only until there is an address', async () => {
    const ctx = setup();
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        boxQuantity: 20,
        windows: { boxDelivery: delivery },
        contacts: { boxDelivery: { contactName: 'Override' } },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.query.where).toHaveBeenCalledWith({
      id: ORDER,
      customerId: CUSTOMER,
      status: OrderStatus.DRAFT,
      version: 1,
    });
    expect(ctx.query.set).toHaveBeenCalledWith(
      expect.objectContaining({ version: 2 }),
    );
    expect(ctx.query.setParameter).toHaveBeenCalledWith(
      'draftConfig',
      JSON.stringify({
        schema_version: 1,
        pendingWindows: { boxDelivery: delivery },
        pendingContacts: { boxDelivery: { contactName: 'Override' } },
      }),
    );
    expect(ctx.boxes.save).toHaveBeenCalledWith({
      orderId: ORDER,
      quantity: 20,
    });
    expect(ctx.stops.save).not.toHaveBeenCalled();
    expect(result).toMatchObject({ changed: true, order: { version: 2 } });
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledExactlyOnceWith(
      {
        action: 'DRAFT_UPDATED',
        actorId: CUSTOMER,
        requestId: REQUEST_ID,
        before: {
          id: ORDER,
          orderNumber: 'ORD-000007',
          serviceId: 3,
          packageId: null,
          status: OrderStatus.DRAFT,
          version: 1,
        },
        after: {
          id: ORDER,
          orderNumber: 'ORD-000007',
          serviceId: 3,
          packageId: null,
          status: OrderStatus.DRAFT,
          version: 2,
        },
      },
      ctx.manager,
    );
    expect(
      ctx.audit.appendDraftAudit.mock.invocationCallOrder[0],
    ).toBeGreaterThan(ctx.boxes.save.mock.invocationCallOrder[0]!);
    expect(result.requirements.missingFields).toContain(
      'addresses.boxDeliveryAddressId',
    );
    expect(result.requirements.validation).toMatchObject({
      localChecksPassed: false,
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: 'REQUIRED_FIELD',
          field: 'addresses.boxDeliveryAddressId',
          severity: 'BLOCKING',
        }),
      ]),
    });
  });

  it('returns all detected invalid patch business fields as 422 before writing', async () => {
    const ctx = setup();
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          inspectionRequested: true,
          windows: { moving },
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: 'DRAFT_VALIDATION_FAILED',
      details: expect.arrayContaining([
        expect.objectContaining({
          field: 'inspectionRequested',
          code: 'FIELD_NOT_APPLICABLE',
          message: expect.any(String),
        }),
        expect.objectContaining({
          field: 'windows.moving',
          code: 'FIELD_NOT_APPLICABLE',
          message: expect.any(String),
        }),
      ]),
    });
    expect(ctx.query.execute).not.toHaveBeenCalled();
    expect(ctx.stops.save).not.toHaveBeenCalled();
    expect(ctx.boxes.save).not.toHaveBeenCalled();
  });

  it('materializes a pending window/contact on address selection and removes pending JSON', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      requestConfig: {
        schema_version: 1,
        pendingWindows: { boxDelivery: delivery },
        pendingContacts: { boxDelivery: { contactName: null } },
      },
    });
    await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        addresses: { boxDeliveryAddressId: ADDRESS },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledWith(
      ADDRESS,
      CUSTOMER,
      ctx.manager,
    );
    expect(ctx.stops.save).toHaveBeenCalledWith([
      expect.objectContaining({
        stopType: OrderStopType.BOX_DELIVERY,
        addressId: ADDRESS,
        addressSnapshot: snapshot,
        contactName: null,
        contactPhone: customer.phone,
        windowStartAt: new Date(delivery.startAt),
        windowEndAt: new Date(delivery.endAt),
      }),
    ]);
    expect(ctx.query.setParameter).toHaveBeenCalledWith(
      'draftConfig',
      JSON.stringify({ schema_version: 1 }),
    );
  });

  it('maps Box + Moving origin to delivery and pickup, retaining one moving phase across two stops', async () => {
    const ctx = setup('BOX_RENTAL_MOVING');
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        addresses: { originAddressId: ADDRESS, destinationAddressId: ADDRESS },
        windows: { moving },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(1);
    expect(ctx.stops.save).toHaveBeenCalledWith([
      expect.objectContaining({
        stopType: OrderStopType.BOX_DELIVERY,
        windowStartAt: null,
      }),
      expect.objectContaining({
        stopType: OrderStopType.PICKUP,
        windowStartAt: new Date(moving.startAt),
      }),
      expect.objectContaining({
        stopType: OrderStopType.DROPOFF,
        windowStartAt: new Date(moving.startAt),
      }),
      expect.objectContaining({
        stopType: OrderStopType.BOX_RETURN_PICKUP,
        windowStartAt: null,
      }),
    ]);
    expect(result.requirements.missingFields).not.toContain('windows.moving');
  });

  it('derives one trip when the customer selects Single Trip', async () => {
    const ctx = setup('FURNITURE_MOVING');
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        inspectionRequested: false,
      },
      REQUEST_ID,
      'draft-test-key',
    );

    expect(ctx.query.setParameter).toHaveBeenCalledWith(
      'draftConfig',
      JSON.stringify({ schema_version: 1, inspectionRequested: false }),
    );
    expect(ctx.transport.save).toHaveBeenCalledWith({
      orderId: ORDER,
      transportMode: 'TRIP_BASED',
      tripCount: 1,
    });
    expect(result.requirements.issues).toEqual([]);
    expect(result.requirements.missingFields).toContain(
      'addresses.originAddressId',
    );
  });

  it('keeps trip count null when the customer requests an inspection', async () => {
    const ctx = setup('FURNITURE_MOVING');
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        inspectionRequested: true,
      },
      REQUEST_ID,
      'draft-test-key',
    );

    expect(ctx.query.setParameter).toHaveBeenCalledWith(
      'draftConfig',
      JSON.stringify({ schema_version: 1, inspectionRequested: true }),
    );
    expect(ctx.transport.save).toHaveBeenCalledWith({
      orderId: ORDER,
      transportMode: 'TRIP_BASED',
      tripCount: null,
    });
    expect(result.requirements.issues).toEqual([]);
  });

  it('re-derives trip count when switching from inspection to Single Trip', async () => {
    const ctx = setup('FURNITURE_MOVING');
    Object.assign(ctx.order.requestConfig, { inspectionRequested: true });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: null,
    });

    await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        inspectionRequested: false,
      },
      REQUEST_ID,
      'draft-test-key',
    );

    expect(ctx.transport.save).toHaveBeenCalledWith({
      orderId: ORDER,
      transportMode: 'TRIP_BASED',
      tripCount: 1,
    });
  });

  it('re-derives trip count when switching from Single Trip to inspection', async () => {
    const ctx = setup('FURNITURE_MOVING');
    Object.assign(ctx.order.requestConfig, { inspectionRequested: false });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: 1,
    });

    await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        inspectionRequested: true,
      },
      REQUEST_ID,
      'draft-test-key',
    );

    expect(ctx.transport.save).toHaveBeenCalledWith({
      orderId: ORDER,
      transportMode: 'TRIP_BASED',
      tripCount: null,
    });
  });

  it('repairs a stale persisted trip count on an unrelated draft update', async () => {
    const ctx = setup('FURNITURE_MOVING');
    Object.assign(ctx.order.requestConfig, { inspectionRequested: false });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: 3,
    });

    await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        customerNotes: 'Keep this note',
      },
      REQUEST_ID,
      'draft-test-key',
    );

    expect(ctx.transport.save).toHaveBeenCalledWith({
      orderId: ORDER,
      transportMode: 'TRIP_BASED',
      tripCount: 1,
    });
  });

  it('does not increment a no-op version and rejects inappropriate or unauthorized input before writes', async () => {
    const ctx = setup();
    ctx.boxes.findOneBy.mockResolvedValue({ quantity: 20 });
    expect(
      await ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 20,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).toMatchObject({ changed: false, order: { version: 1 } });
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
    const outside = new BusinessException(
      'ADDRESS_OUTSIDE_COVERAGE',
      'Not covered',
      HttpStatus.BAD_REQUEST,
    );
    ctx.geography.resolveOwnedCoveredAddress.mockRejectedValue(outside);
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          addresses: { boxDeliveryAddressId: ADDRESS },
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(outside);
    expect(ctx.query.execute).not.toHaveBeenCalled();
    expect(ctx.boxes.save).not.toHaveBeenCalled();
  });

  it('does not write children when CAS fails; propagates child write failure for transaction rollback', async () => {
    const ctx = setup();
    ctx.query.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 20,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
    expect(ctx.boxes.save).not.toHaveBeenCalled();
    const failure = new Error('child write failed');
    ctx.boxes.save.mockRejectedValueOnce(failure);
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          boxQuantity: 20,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(failure);
    expect(ctx.orders.findOneBy).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('propagates audit failure after aggregate writes', async () => {
    const ctx = setup();
    const failure = new Error('audit unavailable');
    ctx.audit.appendDraftAudit.mockRejectedValueOnce(failure);
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        { expectedVersion: 1, boxQuantity: 20 },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toBe(failure);
    expect(ctx.boxes.save).toHaveBeenCalledTimes(1);
  });

  it('preserves an independent stop snapshot after the address-book entry is deleted', async () => {
    const ctx = setup();
    ctx.stops.find.mockResolvedValue([
      {
        id: '00000000-0000-4000-8000-000000000004',
        orderId: ORDER,
        sequenceNo: 1,
        stopType: OrderStopType.BOX_DELIVERY,
        addressId: null,
        addressSnapshot: snapshot,
        contactName: 'Saved contact',
        contactPhone: customer.phone,
        windowStartAt: new Date(delivery.startAt),
        windowEndAt: new Date(delivery.endAt),
      },
    ]);
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        customerNotes: 'Keep my old snapshot',
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
    expect(ctx.stops.save).not.toHaveBeenCalled();
    expect(result.requirements.missingFields).not.toContain(
      'addresses.boxDeliveryAddressId',
    );
    expect(ctx.query.set).toHaveBeenCalledWith(
      expect.objectContaining({ customerNotes: 'Keep my old snapshot' }),
    );
  });

  it('refuses a misconfigured package requiring inspection before locking in the choice', async () => {
    const ctx = setup('FULL_MOVING');
    ctx.catalog.resolveDraftPolicy
      .mockResolvedValueOnce({
        kind: 'FULL_MOVING',
        serviceActive: true,
        packageActive: null,
      })
      .mockResolvedValueOnce({
        kind: 'FULL_MOVING',
        serviceActive: true,
        packageActive: true,
        packageRequiresInspection: true,
      });
    await expect(
      ctx.service.updateDraft(
        identity,
        ORDER,
        {
          expectedVersion: 1,
          packageId: 4,
        },
        REQUEST_ID,
        'draft-test-key',
      ),
    ).rejects.toMatchObject({
      code: 'PACKAGE_CONFIGURATION_REVIEW_REQUIRED',
      status: 409,
    });
    expect(ctx.query.execute).not.toHaveBeenCalled();
  });

  it('allows the initial package selection, but rejects replacing or clearing the chosen package before any write', async () => {
    const ctx = setup('FULL_MOVING');
    ctx.catalog.resolveDraftPolicy.mockResolvedValue({
      kind: 'FULL_MOVING',
      serviceActive: true,
      packageActive: true,
      fullMovingScope: {
        phases: ['moving'],
        contacts: ['pickup', 'dropoff'],
        allowsBoxQuantityUpdate: false,
        allowedExtraComponentCodes: [],
      },
    });
    await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        packageId: 4,
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.query.set).toHaveBeenCalledWith(
      expect.objectContaining({ packageId: 4 }),
    );
    ctx.query.execute.mockClear();
    ctx.catalog.resolveDraftPolicy.mockClear();
    ctx.orders.findOne.mockResolvedValue({ ...ctx.order, packageId: 4 });
    for (const packageId of [5, null]) {
      await expect(
        ctx.service.updateDraft(
          identity,
          ORDER,
          {
            expectedVersion: 1,
            packageId,
          },
          REQUEST_ID,
          'draft-test-key',
        ),
      ).rejects.toMatchObject({ code: 'PACKAGE_LOCKED', status: 409 });
    }
    expect(ctx.query.execute).not.toHaveBeenCalled();
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
    const unchanged = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        packageId: 4,
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(unchanged.changed).toBe(false);
    expect(ctx.query.execute).not.toHaveBeenCalled();
  });

  it('saves one storage date, merges the other and returns backend duration without persisting it', async () => {
    const ctx = setup();
    const first = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        temporaryStorage: { requested: true, storageStartDate: '2026-12-10' },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(first.temporaryStorage).toEqual({
      requested: true,
      storageStartDate: '2026-12-10',
      storageEndDate: null,
      storageDays: null,
    });
    expect(first.requirements.missingFields).toContain(
      'temporaryStorage.storageEndDate',
    );
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      requestConfig: {
        schema_version: 2,
        temporaryStorage: { requested: true, storageStartDate: '2026-12-10' },
      },
    });
    const second = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        temporaryStorage: { requested: true, storageEndDate: '2026-12-13' },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(second.temporaryStorage).toEqual({
      requested: true,
      storageStartDate: '2026-12-10',
      storageEndDate: '2026-12-13',
      storageDays: 3,
    });
    expect(ctx.query.setParameter).toHaveBeenLastCalledWith(
      'draftConfig',
      JSON.stringify({
        schema_version: 2,
        temporaryStorage: {
          requested: true,
          storageStartDate: '2026-12-10',
          storageEndDate: '2026-12-13',
        },
      }),
    );
  });

  it('preserves a valid Full Moving property edit when the package becomes ineligible', async () => {
    const ctx = setup('FULL_MOVING');
    ctx.orders.findOne.mockResolvedValue({ ...ctx.order, packageId: 4 });
    ctx.catalog.resolveDraftPolicy.mockResolvedValue({
      kind: 'FULL_MOVING',
      serviceActive: true,
      packageActive: true,
      fullMovingScope: {
        phases: ['moving'],
        contacts: ['pickup', 'dropoff'],
        allowsBoxQuantityUpdate: false,
        allowedExtraComponentCodes: [],
      },
    });
    ctx.property.findOneBy.mockResolvedValue({
      areaM2: '70.00',
      roomsCount: 2,
    });
    ctx.catalog.reviewPackageEligibility.mockResolvedValue([
      {
        code: 'PACKAGE_NOT_ELIGIBLE',
        field: 'packageId',
        message: 'Review package',
      },
    ]);
    const result = await ctx.service.updateDraft(
      identity,
      ORDER,
      {
        expectedVersion: 1,
        propertyDetails: { areaM2: 90.5 },
      },
      REQUEST_ID,
      'draft-test-key',
    );
    expect(ctx.property.save).toHaveBeenCalledWith({
      orderId: ORDER,
      areaM2: '90.50',
      roomsCount: 2,
    });
    expect(ctx.query.set).toHaveBeenCalledWith(
      expect.objectContaining({ packageId: 4 }),
    );
    expect(result.requirements.issues).toContainEqual(
      expect.objectContaining({ code: 'PACKAGE_NOT_ELIGIBLE' }),
    );
  });
});
