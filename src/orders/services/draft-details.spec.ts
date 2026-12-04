import { HttpStatus } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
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
import { OrdersService } from './orders.service.js';

const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const ORDER = '00000000-0000-4000-8000-000000000002';
const ADDRESS = '00000000-0000-4000-8000-000000000003';
const DESTINATION_ADDRESS = '00000000-0000-4000-8000-000000000004';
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
const now = new Date('2026-12-01T10:00:00Z');
const delivery = {
  startAt: '2026-12-10T08:00:00.000Z',
  endAt: '2026-12-10T10:00:00.000Z',
};
const moving = {
  startAt: '2026-12-10T10:00:00.000Z',
  endAt: '2026-12-10T12:00:00.000Z',
};
const returning = {
  startAt: '2026-12-11T08:00:00.000Z',
  endAt: '2026-12-11T10:00:00.000Z',
};
const rawSnapshot = {
  schema_version: 1,
  address: 'test saved address',
  privateField: 'must not leak',
};
const addressView = {
  label: 'Home',
  addressLine: 'Saved address line',
  areaId: '9007199254740993',
  building: null,
  floorNo: 0,
  elevatorType: 'NONE',
  propertyType: 'HOUSE',
  latitude: 33.5,
  longitude: 36.3,
  accessNotes: null,
};

function stop(
  stopType: OrderStopType,
  sequenceNo: number,
  window = moving,
  addressId: string | null = ADDRESS,
) {
  return {
    id: 'stop-' + sequenceNo,
    orderId: ORDER,
    stopType,
    sequenceNo,
    addressId,
    addressSnapshot: rawSnapshot,
    windowStartAt: new Date(window.startAt),
    windowEndAt: new Date(window.endAt),
    contactName: 'Saved contact',
    contactPhone: '+963912345678',
  };
}

function setup(kind: OrderDraftPolicy['kind'] = 'BOX_RENTAL') {
  const order = {
    id: ORDER,
    orderNumber: 'ORD-000007',
    customerId: CUSTOMER,
    serviceId: 3,
    packageId: null,
    status: OrderStatus.DRAFT,
    version: 5,
    requestConfig: { schema_version: 1 },
    customerNotes: 'saved note',
    createdAt: now,
    updatedAt: now,
    internalNotes: 'must not leak',
  };
  const orders = { findOne: vi.fn().mockResolvedValue(order) };
  const stops = { find: vi.fn().mockResolvedValue([]) };
  const details = () => ({ findOneBy: vi.fn().mockResolvedValue(null) });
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
    queryRunner: { isTransactionActive: true },
    getRepository: vi.fn((entity: unknown) => repositories.get(entity)),
  };
  const dataSource = {
    transaction: vi.fn(
      async (
        _isolation: string,
        work: (value: typeof manager) => Promise<unknown>,
      ) => work(manager),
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
    resolveOwnedCoveredAddress: vi.fn(),
    projectDraftAddressSnapshot: vi
      .fn()
      .mockReturnValue({ ...addressView, privateField: 'must not leak' }),
  };
  const audit = { appendDraftAudit: vi.fn().mockResolvedValue(undefined) };
  const service = new OrdersService(
    dataSource as unknown as DataSource,
    users as unknown as UsersService,
    roles as unknown as RolesService,
    catalog,
    geography,
    { assertNoProtectedReferences: vi.fn() },
    audit,
    new IdempotencyService(),
  );
  return {
    order,
    orders,
    stops,
    boxes,
    property,
    transport,
    manager,
    dataSource,
    users,
    roles,
    catalog,
    geography,
    service,
    audit,
  };
}

function setupFurnitureQuote() {
  const ctx = setup('FURNITURE_MOVING');
  Object.assign(ctx.order.requestConfig, { inspectionRequested: false });
  const originSnapshot = {
    ...addressView,
    schema_version: 1,
    governorateId: 1,
    deliveryZoneId: 2,
    areaName: 'Origin area',
    governorateName: 'Damascus',
  };
  const destinationSnapshot = {
    ...originSnapshot,
    latitude: 33.6,
    floorNo: 2,
    label: 'Destination',
  };
  const pickup = {
    ...stop(OrderStopType.PICKUP, 2, moving, ADDRESS),
    addressSnapshot: originSnapshot,
  };
  const dropoff = {
    ...stop(OrderStopType.DROPOFF, 3, moving, DESTINATION_ADDRESS),
    addressSnapshot: destinationSnapshot,
  };

  ctx.stops.find.mockResolvedValue([pickup, dropoff]);
  ctx.transport.findOneBy.mockResolvedValue({
    transportMode: 'TRIP_BASED',
    tripCount: 1,
  });
  ctx.geography.projectDraftAddressSnapshot.mockImplementation(
    (snapshot) => snapshot,
  );
  ctx.geography.resolveOwnedCoveredAddress.mockImplementation(
    async (addressId: string) => {
      if (addressId === ADDRESS)
        return { addressId, snapshot: { ...originSnapshot } };
      if (addressId === DESTINATION_ADDRESS)
        return { addressId, snapshot: { ...destinationSnapshot } };
      throw new Error('Unexpected address lookup');
    },
  );

  const inspect = () =>
    ctx.service.inspectFurnitureMovingDraftForQuote(
      identity,
      ORDER,
      5,
      ctx.manager as unknown as EntityManager,
    );

  const facts = () =>
    ctx.service.getFurnitureMovingSingleTripFacts(
      identity,
      ORDER,
      5,
      ctx.manager as unknown as EntityManager,
    );

  return {
    ...ctx,
    originSnapshot,
    destinationSnapshot,
    pickup,
    dropoff,
    inspect,
    facts,
  };
}

describe('Saved draft details', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('only reads owned drafts and refuses foreign, non-draft, or forbidden reads before loading children', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.service.getDraftDetails(identity, ORDER),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    expect(ctx.orders.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ORDER, customerId: CUSTOMER } }),
    );
    ctx.orders.findOne.mockResolvedValueOnce({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
    });
    await expect(
      ctx.service.getDraftDetails(identity, ORDER),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_DRAFT' });
    ctx.roles.getPermissionScope.mockResolvedValueOnce(null);
    await expect(
      ctx.service.getDraftDetails(identity, ORDER),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(5, 'orders.read');
    expect(ctx.stops.find).not.toHaveBeenCalled();
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
  });

  it('restores a deleted address snapshot and pending inputs in a consistent read, without exposing raw storage', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      requestConfig: {
        schema_version: 1,
        pendingWindows: { boxReturn: returning },
        pendingContacts: { boxReturnPickup: { contactName: null } },
        temporaryStorage: { requested: true, period: returning },
      },
    });
    ctx.stops.find.mockResolvedValue([
      stop(OrderStopType.BOX_DELIVERY, 1, delivery, null),
    ]);
    ctx.boxes.findOneBy.mockResolvedValue({ quantity: 20 });
    const result = await ctx.service.getDraftDetails(identity, ORDER);
    expect(ctx.dataSource.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(ctx.catalog.resolveDraftPolicy).toHaveBeenCalledWith(
      3,
      null,
      ctx.manager,
      'read',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
    expect(ctx.geography.projectDraftAddressSnapshot).toHaveBeenCalledWith(
      rawSnapshot,
    );
    expect(result).toMatchObject({
      version: 5,
      customerNotes: 'saved note',
      boxQuantity: 20,
      addresses: { boxDelivery: { addressId: null, snapshot: addressView } },
      windows: { boxDelivery: delivery, boxReturn: returning },
      contacts: {
        boxDelivery: { contactName: 'Saved contact' },
        boxReturnPickup: { contactName: null },
      },
      inspectionRequested: null,
      temporaryStorage: {
        requested: true,
        period: returning,
        storageStartDate: null,
        storageEndDate: null,
        storageDays: null,
      },
      requirements: {
        missingFields: [
          'addresses.boxReturnAddressId',
          'temporaryStorage.storageStartDate',
          'temporaryStorage.storageEndDate',
        ],
        issues: [],
      },
    });
    expect(result.addresses.boxDelivery?.snapshot).toEqual(addressView);
    expect(result.stops[0].snapshot).toEqual(addressView);
    expect(result).not.toHaveProperty('internalNotes');
    expect(result).not.toHaveProperty('requestConfig');
    expect(result.requirements).not.toHaveProperty('readyForNextAction');
    expect(result.requirements.validation).toMatchObject({
      localChecksPassed: false,
      blockingSections: ['ADDRESSES', 'EXTRAS'],
      issues: expect.arrayContaining([
        expect.objectContaining({
          field: 'addresses.boxReturnAddressId',
          code: 'REQUIRED_FIELD',
          severity: 'BLOCKING',
        }),
      ]),
    });
    expect(JSON.stringify(result)).not.toContain('privateField');
  });

  it('returns one moving window and two logical addresses for Box + Moving', async () => {
    const ctx = setup('BOX_RENTAL_MOVING');
    ctx.stops.find.mockResolvedValue([
      stop(OrderStopType.BOX_DELIVERY, 1, delivery),
      stop(OrderStopType.PICKUP, 2),
      stop(OrderStopType.DROPOFF, 3),
      stop(OrderStopType.BOX_RETURN_PICKUP, 4, returning),
    ]);
    ctx.boxes.findOneBy.mockResolvedValue({ quantity: 15 });
    const result = await ctx.service.getDraftDetails(identity, ORDER);
    expect(Object.keys(result.addresses)).toEqual(['origin', 'destination']);
    expect(result.windows).toEqual({
      boxDelivery: delivery,
      moving,
      boxReturn: returning,
    });
    expect(result.stops).toHaveLength(4);
    expect(result.requirements).toMatchObject({
      missingFields: [],
      issues: [],
      validation: {
        localChecksPassed: true,
        blockingSections: [],
        issues: [expect.objectContaining({ severity: 'WARNING' })],
      },
    });
  });

  it('returns the backend-derived Single Trip count and reports stale persisted counts', async () => {
    const ctx = setup('FURNITURE_MOVING');
    Object.assign(ctx.order.requestConfig, { inspectionRequested: false });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: 3,
    });

    const result = await ctx.service.getDraftDetails(identity, ORDER);

    expect(result).toMatchObject({
      inspectionRequested: false,
      tripCount: 1,
    });
    expect(result.requirements.issues).toContainEqual(
      expect.objectContaining({ code: 'SINGLE_TRIP_COUNT_MISMATCH' }),
    );
  });

  it('returns null trip count for Inspection even if stale persisted data exists', async () => {
    const ctx = setup('FURNITURE_MOVING');
    Object.assign(ctx.order.requestConfig, { inspectionRequested: true });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: 1,
    });

    const result = await ctx.service.getDraftDetails(identity, ORDER);

    expect(result).toMatchObject({
      inspectionRequested: true,
      tripCount: null,
    });
    expect(result.requirements.issues).toContainEqual(
      expect.objectContaining({ code: 'INSPECTION_TRIP_COUNT_MISMATCH' }),
    );
  });

  it('returns inactive Full Moving drafts and exposes preserved out-of-scope stops for review', async () => {
    const ctx = setup('FULL_MOVING');
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      packageId: 4,
      requestConfig: {
        schema_version: 1,
        extraComponentCodes: ['PACKING'],
        inspectionRequested: false,
      },
    });
    ctx.catalog.resolveDraftPolicy.mockResolvedValue({
      kind: 'FULL_MOVING',
      serviceActive: false,
      packageActive: false,
      fullMovingScope: {
        phases: ['moving'],
        contacts: ['pickup', 'dropoff'],
        allowsBoxQuantityUpdate: false,
        allowedExtraComponentCodes: [],
      },
    });
    ctx.stops.find.mockResolvedValue([
      stop(OrderStopType.BOX_DELIVERY, 1, delivery),
      stop(OrderStopType.PICKUP, 2),
      stop(OrderStopType.DROPOFF, 3),
    ]);
    ctx.property.findOneBy.mockResolvedValue({
      areaM2: '90.50',
      roomsCount: 2,
    });
    ctx.catalog.reviewPackageEligibility.mockResolvedValue([
      {
        code: 'PACKAGE_NOT_ELIGIBLE',
        field: 'packageId',
        message: 'Review package',
        internal: 'must not leak',
      },
    ]);
    const result = await ctx.service.getDraftDetails(identity, ORDER);
    expect(result.propertyDetails).toEqual({ areaM2: 90.5, roomsCount: 2 });
    expect(result.inspectionRequested).toBe(false);
    expect(result.extraComponentCodes).toEqual(['PACKING']);
    expect(result.stops[0]).toMatchObject({
      stopType: OrderStopType.BOX_DELIVERY,
      applicable: false,
      window: delivery,
    });
    expect(result.requirements.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        'STOP_SCOPE_REVIEW_REQUIRED',
        'SERVICE_INACTIVE',
        'PACKAGE_INACTIVE',
        'EXTRA_NOT_ALLOWED',
        'PACKAGE_NOT_ELIGIBLE',
      ]),
    );
    expect(JSON.stringify(result)).not.toContain('must not leak');
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
  });

  it('fails closed instead of returning an invalid or unrecognized safe snapshot projection', async () => {
    const ctx = setup();
    ctx.stops.find.mockResolvedValue([
      stop(OrderStopType.BOX_DELIVERY, 1, delivery),
    ]);
    ctx.geography.projectDraftAddressSnapshot.mockReturnValue({
      ...addressView,
      addressLine: { private: 'unexpected object' },
    });
    await expect(
      ctx.service.getDraftDetails(identity, ORDER),
    ).rejects.toThrow();
  });

  it('inspects an owned Single Trip draft for a quote', async () => {
    const ctx = setupFurnitureQuote();
    const result = await ctx.inspect();

    expect(result.tripCount).toBe(1);
    expect(result.inspectionRequested).toBe(false);
    expect(result.requirements.validation.localChecksPassed).toBe(true);
    expect(ctx.roles.getPermissionScope).toHaveBeenCalledWith(
      5,
      'quotes.request',
    );
    expect(ctx.orders.findOne).toHaveBeenCalledWith({
      where: { id: ORDER, customerId: CUSTOMER },
      lock: { mode: 'pessimistic_write' },
    });
    expect(ctx.catalog.resolveDraftPolicy).toHaveBeenCalledTimes(1);
    expect(ctx.catalog.resolveDraftPolicy).toHaveBeenCalledWith(
      3,
      null,
      ctx.manager,
      'write',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(2);
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledWith(
      ADDRESS,
      CUSTOMER,
      ctx.manager,
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledWith(
      DESTINATION_ADDRESS,
      CUSTOMER,
      ctx.manager,
    );
    expect(result.requirements.validation.pendingChecks).toEqual([
      'OPERATIONAL_AVAILABILITY',
      'WORKFLOW_PREREQUISITES',
    ]);
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('rejects a stale version before loading draft details', async () => {
    const ctx = setup('FURNITURE_MOVING');

    await expect(
      ctx.service.inspectFurnitureMovingDraftForQuote(
        identity,
        ORDER,
        4,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });

    expect(ctx.stops.find).not.toHaveBeenCalled();
  });

  it('rejects a request for another customer order', async () => {
    const ctx = setup('FURNITURE_MOVING');

    ctx.orders.findOne.mockResolvedValueOnce(null);

    await expect(
      ctx.service.inspectFurnitureMovingDraftForQuote(
        identity,
        ORDER,
        5,
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });

    expect(ctx.stops.find).not.toHaveBeenCalled();
  });

  it('aggregates uncovered and missing saved addresses as blocking issues', async () => {
    const ctx = setupFurnitureQuote();
    ctx.geography.resolveOwnedCoveredAddress
      .mockRejectedValueOnce(
        new BusinessException(
          'LOCATION_NOT_COVERED',
          'Location not covered',
          HttpStatus.UNPROCESSABLE_ENTITY,
        ),
      )
      .mockRejectedValueOnce(
        new BusinessException(
          'ADDRESS_NOT_FOUND',
          'Address not found',
          HttpStatus.NOT_FOUND,
        ),
      );

    const result = await ctx.inspect();

    expect(result.requirements.validation.localChecksPassed).toBe(false);
    expect(result.requirements.validation.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'addresses.originAddressId',
          code: 'LOCATION_NOT_COVERED',
          severity: 'BLOCKING',
          category: 'CONFLICT',
        }),
        expect.objectContaining({
          field: 'addresses.destinationAddressId',
          code: 'ADDRESS_NOT_FOUND',
          severity: 'BLOCKING',
          category: 'CONFLICT',
        }),
      ]),
    );
    expect(result.requirements.validation.pendingChecks).toContain(
      'GEOGRAPHY_COVERAGE',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(2);
  });

  it('blocks changed operational address facts without changing the saved snapshot', async () => {
    const ctx = setupFurnitureQuote();
    ctx.geography.resolveOwnedCoveredAddress.mockResolvedValueOnce({
      addressId: ADDRESS,
      snapshot: { ...ctx.originSnapshot, floorNo: 4 },
    });

    const result = await ctx.inspect();

    expect(result.requirements.validation.localChecksPassed).toBe(false);
    expect(result.requirements.issues).toContainEqual(
      expect.objectContaining({
        field: 'addresses.originAddressId',
        code: 'ADDRESS_RESELECTION_REQUIRED',
      }),
    );
    expect(result.addresses.origin?.snapshot.floorNo).toBe(0);
    expect(ctx.pickup.addressSnapshot.floorNo).toBe(0);
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('asks for reselection if the draft address-book reference was deleted', async () => {
    const ctx = setupFurnitureQuote();
    ctx.stops.find.mockResolvedValue([
      { ...ctx.pickup, addressId: null },
      ctx.dropoff,
    ]);

    const result = await ctx.inspect();

    expect(result.requirements.validation.localChecksPassed).toBe(false);
    expect(result.requirements.issues).toContainEqual(
      expect.objectContaining({
        field: 'addresses.originAddressId',
        code: 'ADDRESS_RESELECTION_REQUIRED',
      }),
    );
    expect(result.addresses.origin?.addressId).toBeNull();
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(1);
    expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledWith(
      DESTINATION_ADDRESS,
      CUSTOMER,
      ctx.manager,
    );
  });

  it('does not block a cosmetic label change', async () => {
    const ctx = setupFurnitureQuote();
    ctx.geography.resolveOwnedCoveredAddress.mockResolvedValueOnce({
      addressId: ADDRESS,
      snapshot: { ...ctx.originSnapshot, label: 'Renamed address' },
    });

    const result = await ctx.inspect();

    expect(result.requirements.validation.localChecksPassed).toBe(true);
    expect(result.requirements.issues).toEqual([]);
    expect(result.requirements.validation.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'REQUESTED_WINDOW_NOT_CONFIRMED',
          severity: 'WARNING',
        }),
      ]),
    );
  });

  it('propagates Geography system failures rather than hiding them as validation issues', async () => {
    const ctx = setupFurnitureQuote();
    const failure = new BusinessException(
      'AREA_BOUNDARY_UNAVAILABLE',
      'Area boundary unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    ctx.geography.resolveOwnedCoveredAddress.mockRejectedValueOnce(failure);

    await expect(ctx.inspect()).rejects.toBe(failure);
  });

  it('does not revalidate live addresses when the customer merely resumes a draft', async () => {
    const ctx = setupFurnitureQuote();
    const result = await ctx.service.getDraftDetails(identity, ORDER);

    expect(result.requirements.validation.localChecksPassed).toBe(true);
    expect(result.requirements.validation.pendingChecks).toContain(
      'GEOGRAPHY_COVERAGE',
    );
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
  });

  it('exposes only authoritative Single Trip facts for routing and pricing', async () => {
    const ctx = setupFurnitureQuote();

    const result = await ctx.facts();

    expect(result).toEqual({
      orderId: ORDER,
      orderVersion: 5,
      serviceId: 3,
      serviceSlug: 'furniture-moving',
      trips: { flow: 'SINGLE_TRIP', count: 1 },
      origin: {
        latitude: 33.5,
        longitude: 36.3,
        floorNo: 0,
        elevatorType: 'NONE',
      },
      destination: {
        latitude: 33.6,
        longitude: 36.3,
        floorNo: 2,
        elevatorType: 'NONE',
      },
    });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('never supplies pricing facts when current address validation blocks the order', async () => {
    const ctx = setupFurnitureQuote();
    ctx.geography.resolveOwnedCoveredAddress.mockRejectedValueOnce(
      new BusinessException(
        'LOCATION_NOT_COVERED',
        'Location not covered',
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );

    await expect(ctx.facts()).rejects.toMatchObject({
      code: 'DRAFT_VALIDATION_FAILED',
      details: [
        expect.objectContaining({
          code: 'LOCATION_NOT_COVERED',
          field: 'addresses.originAddressId',
        }),
      ],
    });
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('does not supply pricing facts for an inactive service', async () => {
    const ctx = setupFurnitureQuote();
    ctx.catalog.resolveDraftPolicy.mockResolvedValue({
      kind: 'FURNITURE_MOVING',
      serviceActive: false,
      packageActive: null,
    });

    await expect(ctx.facts()).rejects.toMatchObject({
      code: 'DRAFT_VALIDATION_FAILED',
      details: [expect.objectContaining({ code: 'SERVICE_INACTIVE' })],
    });
  });

  it('does not infer a trip count for an inspection request', async () => {
    const ctx = setupFurnitureQuote();
    Object.assign(ctx.order.requestConfig, { inspectionRequested: true });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: null,
    });

    await expect(ctx.facts()).rejects.toMatchObject({
      code: 'ASSESSMENT_REQUIRED',
    });
  });

  it('does not silently omit requested temporary storage from pricing', async () => {
    const ctx = setupFurnitureQuote();
    Object.assign(ctx.order.requestConfig, {
      schema_version: 2,
      temporaryStorage: {
        requested: true,
        storageStartDate: '2026-12-10',
        storageEndDate: '2026-12-12',
      },
    });

    await expect(ctx.facts()).rejects.toMatchObject({
      code: 'MANUAL_PRICE_REQUIRED',
    });
  });
});
