import { isDeepStrictEqual } from 'node:util';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { RoutingService } from '../../geography/services/routing.service.js';
import type { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import { PricingRateCompatibility } from '../../modules/pricing/pricing-rate-compatibility.js';
import { PricingRateReader } from '../../modules/pricing/pricing-rate-reader.js';
import { PricingTaxRateReader } from '../../modules/pricing/pricing-tax-rate-reader.js';
import { PricingService } from '../../modules/pricing/pricing.service.js';
import { RATE_REGISTRY } from '../../modules/pricing/rate-registry.js';
import type { RateType } from '../../modules/pricing/rate-registry.js';
import type { RateCandidate } from '../../modules/pricing/rate-resolver.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import type { RolesService } from '../../roles/roles.service.js';
import { UserStatus } from '../../users/user-status.enum.js';
import type { UsersService } from '../../users/users.service.js';
import { OrderEntity } from '../entities/order.entity.js';
import { OrderStatusHistoryEntity } from '../entities/order-status-history.entity.js';
import { OrderStopEntity } from '../entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from '../entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from '../entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from '../entities/order-transport-details.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import type { OrderDraftPolicy } from './order-catalog.port.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { OrdersService } from './orders.service.js';
import { OrderQuoteReader } from './order-quote-reader.js';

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
    version: 5,
    requestConfig: { schema_version: 1 },
    customerNotes: 'saved note',
    createdAt: now,
    updatedAt: now,
    internalNotes: 'must not leak',
  };
  const orders = {
    findOne: vi.fn().mockResolvedValue(order),
    findOneByOrFail: vi.fn().mockResolvedValue(order),
    find: vi.fn().mockResolvedValue([order]),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const history = { insert: vi.fn().mockResolvedValue({}) };
  const stops = { find: vi.fn().mockResolvedValue([]) };
  const details = () => ({ findOneBy: vi.fn().mockResolvedValue(null) });
  const boxes = details();
  const property = details();
  const transport = {
    ...details(),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const repositories = new Map<unknown, unknown>([
    [OrderEntity, orders],
    [OrderStatusHistoryEntity, history],
    [OrderStopEntity, stops],
    [OrderBoxDetailsEntity, boxes],
    [OrderPropertyDetailsEntity, property],
    [OrderTransportDetailsEntity, transport],
  ]);
  const manager = {
    queryRunner: { isTransactionActive: true },
    createQueryBuilder: vi.fn(() => ({
      innerJoinAndSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      setLock: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue(customer),
    })),
    getRepository: vi.fn((entity: unknown) => repositories.get(entity)),
  };
  const dataSource = {
    getRepository: vi.fn((entity: unknown) => repositories.get(entity)),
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
    lockPermissionScope: vi.fn().mockResolvedValue(PermissionScope.OWN),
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
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: demoEnabled }),
    ),
  );
  return {
    order,
    orders,
    history,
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

function setupFurnitureQuote(demoEnabled = false) {
  const ctx = setup('FURNITURE_MOVING', demoEnabled);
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

  it.each(['BOX_RENTAL', 'BOX_RENTAL_MOVING'] as const)(
    'rechecks all customer addresses and produces selected-quantity quote facts for %s',
    async (kind) => {
      const ctx = setup(kind, true);
      const bundle = kind === 'BOX_RENTAL_MOVING';
      const stops = [
        stop(OrderStopType.BOX_DELIVERY, 1, delivery, ADDRESS),
        ...(bundle
          ? [
              stop(OrderStopType.PICKUP, 2, moving, ADDRESS),
              stop(OrderStopType.DROPOFF, 3, moving, DESTINATION_ADDRESS),
            ]
          : []),
        stop(
          OrderStopType.BOX_RETURN_PICKUP,
          4,
          returning,
          DESTINATION_ADDRESS,
        ),
      ].map((value) => ({
        ...value,
        id: '00000000-0000-4000-8000-00000000000' + (value.sequenceNo + 5),
      }));
      ctx.stops.find.mockResolvedValue(stops);
      ctx.geography.resolveOwnedCoveredAddress.mockImplementation(
        async (addressId: string) => ({ addressId, snapshot: rawSnapshot }),
      );
      ctx.boxes.findOneBy.mockResolvedValue({ quantity: 20 });
      Object.assign(ctx.order.requestConfig, {
        boxCalculator: {
          propertyType: 'HOME',
          roomsCount: 3,
          density: 'medium',
          formulaVersion: 'box-count-v2',
          estimatedQuantity: 14,
          selectedQuantity: 20,
        },
        ...(bundle ? { extraComponentCodes: ['PACKING'] } : {}),
      });
      const read = () =>
        ctx.service.getCustomerQuoteOrderFacts(
          identity,
          ORDER,
          5,
          ctx.manager as unknown as EntityManager,
        );
      const facts = await read();
      expect(facts).toMatchObject({
        serviceSlug: bundle ? 'box-rental-moving' : 'box-rental',
        boxQuantity: 20,
        calculator: { estimatedQuantity: 14, selectedQuantity: 20 },
        packingByCompany: bundle,
        deliveryWindow: delivery,
        returnWindow: returning,
      });
      expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(2);
      ctx.geography.resolveOwnedCoveredAddress.mockResolvedValueOnce({
        addressId: ADDRESS,
        snapshot: { ...rawSnapshot, latitude: 34 },
      });
      await expect(read()).rejects.toMatchObject({
        code: 'DRAFT_VALIDATION_FAILED',
      });
      Object.assign(ctx.order.requestConfig, {
        schema_version: 2,
        temporaryStorage: {
          requested: true,
          storageStartDate: '2026-12-12',
          storageEndDate: '2026-12-13',
        },
      });
      await expect(read()).resolves.toMatchObject({
        storage: {
          storageStartDate: '2026-12-12',
          storageEndDate: '2026-12-13',
          storageDays: 1,
        },
      });
    },
  );

  it.each([true, false])(
    'reads authoritative Full Moving package facts (boxes=%s)',
    async (withBoxes) => {
      const ctx = setup('FULL_MOVING', true);
      const pkg = {
        id: 4,
        serviceId: 3,
        code: 'HOME_SMALL',
        includedBoxes: withBoxes ? 30 : 0,
        includedTrips: 1,
        includedRentalDays: 7,
        includesPacking: true,
        includesDisassembly: true,
        includesAssembly: true,
        includesArrangement: true,
      };
      ctx.orders.findOne.mockResolvedValue({ ...ctx.order, packageId: pkg.id });
      const policy: OrderDraftPolicy = {
        kind: 'FULL_MOVING',
        serviceActive: true,
        packageActive: true,
        packageRequiresInspection: false,
        fullMovingPackage: pkg,
        allowedExtraComponentCodes: [],
        fullMovingScope: {
          phases: withBoxes
            ? ['boxDelivery', 'moving', 'boxReturn']
            : ['moving'],
          contacts: withBoxes
            ? ['boxDelivery', 'pickup', 'dropoff', 'boxReturnPickup']
            : ['pickup', 'dropoff'],
          allowsBoxQuantityUpdate: false,
          allowedExtraComponentCodes: [],
        },
        ...(withBoxes
          ? {
              fullMovingBoxAddresses: {
                boxDelivery: 'originAddressId',
                boxReturn: 'destinationAddressId',
              },
            }
          : {}),
      };
      ctx.catalog.resolveDraftPolicy.mockResolvedValue(policy);
      ctx.property.findOneBy.mockResolvedValue({ areaM2: null, roomsCount: 3 });
      ctx.stops.find.mockResolvedValue(
        [
          ...(withBoxes
            ? [stop(OrderStopType.BOX_DELIVERY, 1, delivery, ADDRESS)]
            : []),
          stop(OrderStopType.PICKUP, 2, moving, ADDRESS),
          stop(OrderStopType.DROPOFF, 3, moving, DESTINATION_ADDRESS),
          ...(withBoxes
            ? [
                stop(
                  OrderStopType.BOX_RETURN_PICKUP,
                  4,
                  returning,
                  DESTINATION_ADDRESS,
                ),
              ]
            : []),
        ].map((value) => ({
          ...value,
          id: '00000000-0000-4000-8000-00000000000' + (value.sequenceNo + 5),
        })),
      );
      ctx.geography.resolveOwnedCoveredAddress.mockImplementation(
        async (addressId: string) => ({ addressId, snapshot: rawSnapshot }),
      );
      const read = () =>
        ctx.service.getCustomerQuoteOrderFacts(
          identity,
          ORDER,
          5,
          ctx.manager as unknown as EntityManager,
        );
      await expect(read()).resolves.toMatchObject({
        serviceSlug: 'full-moving',
        package: pkg,
        selectedComponents: [],
        movingWindow: moving,
        rental: withBoxes
          ? { deliveryWindow: delivery, returnWindow: returning }
          : null,
      });
      expect(ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(2);
      ctx.catalog.resolveDraftPolicy.mockResolvedValue({
        ...policy,
        packageActive: false,
      });
      await expect(read()).rejects.toMatchObject({
        code: 'DRAFT_VALIDATION_FAILED',
      });
    },
  );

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
    expect(ctx.roles.lockPermissionScope).toHaveBeenCalledWith(
      ctx.manager,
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

// Cross-module contract proof only: Quotes owns the production orchestration,
// resource checks, tax policy, persistence and issuance. The mock database
// and OSRM response are deterministic; no live route or real tariff is assumed.
function setupFurniturePricingIntegration() {
  const ctx = setupFurnitureQuote();
  const dataSource = ctx.dataSource as unknown as DataSource;
  const manager = ctx.manager as unknown as EntityManager;
  ctx.manager.queryRunner.isTransactionActive = false;
  ctx.dataSource.transaction.mockImplementation(async (isolation, work) => {
    expect(isolation).toBe('REPEATABLE READ');
    expect(ctx.manager.queryRunner.isTransactionActive).toBe(false);
    ctx.manager.queryRunner.isTransactionActive = true;
    try {
      return await work(ctx.manager);
    } finally {
      ctx.manager.queryRunner.isTransactionActive = false;
    }
  });

  const pricingCatalog = {
    findServiceById: vi
      .fn<CatalogReader['findServiceById']>()
      .mockResolvedValue({
        id: ctx.order.serviceId,
        slug: ServiceSlug.FURNITURE_MOVING,
        nameAr: '',
        nameEn: '',
        isActive: true,
      }),
  } as unknown as CatalogReader;

  const amounts: Partial<Record<RateType, string>> = {
    FURNITURE_TRIP_BASE: '1000.0000',
    TRANSPORT_DISTANCE: '50.0000',
    FLOOR_NONE: '500.0000',
  };
  const rateReader = new PricingRateReader();
  const findCandidates = vi
    .spyOn(rateReader, 'findCandidates')
    .mockImplementation(async ({ rateTypes }, transactionManager) => {
      expect(transactionManager).toBe(manager);
      expect(ctx.manager.queryRunner.isTransactionActive).toBe(true);
      return rateTypes.map((rateType): RateCandidate => {
        const amount = amounts[rateType];
        if (amount === undefined) {
          throw new Error('Unexpected tariff requested by pricing');
        }
        return {
          id: rateType + '-id',
          rateType,
          currencyCode: 'SYP',
          amount,
          pricingUnit: RATE_REGISTRY[rateType].units[0],
          componentId: null,
          packageId: null,
          deliveryZoneId: null,
          serviceId:
            rateType === 'TRANSPORT_DISTANCE' ? null : ctx.order.serviceId,
          effectiveFrom: new Date(0),
          effectiveTo: null,
        };
      });
    });
  const pricing = new PricingService(
    manager,
    pricingCatalog,
    rateReader,
    new PricingRateCompatibility(pricingCatalog),
    new PricingTaxRateReader(),
  );
  const calculate = vi.spyOn(pricing, 'calculate');
  const routing = new RoutingService(
    new ConfigService({ OSRM_BASE_URL: 'http://127.0.0.1:5000' }),
  );

  const successfulRoute = () =>
    new Response(
      JSON.stringify({
        code: 'Ok',
        routes: [{ distance: 10000, duration: 900 }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
    expect(ctx.manager.queryRunner.isTransactionActive).toBe(false);
    return successfulRoute();
  });
  vi.stubGlobal('fetch', fetchMock);

  // Representative future Quotes orchestration. Obtain a route outside
  // the database transaction; revalidate and compare trusted facts before
  // invoking the actual PricingService under the next transaction.
  async function calculateSubtotal() {
    const first = await dataSource.transaction('REPEATABLE READ', (tx) =>
      ctx.service.getFurnitureMovingSingleTripFacts(identity, ORDER, 5, tx),
    );
    const route = await routing.getRoute(first.origin, first.destination);
    return dataSource.transaction('REPEATABLE READ', async (tx) => {
      const current = await ctx.service.getFurnitureMovingSingleTripFacts(
        identity,
        ORDER,
        5,
        tx,
      );
      if (!isDeepStrictEqual(first, current)) {
        throw new BusinessException(
          'ORDER_VERSION_CONFLICT',
          'Order facts changed during routing. Refresh and try again.',
          HttpStatus.CONFLICT,
        );
      }
      return pricing.calculate(
        {
          serviceSlug: current.serviceSlug,
          serviceId: current.serviceId,
          asOf: new Date(),
          facts: {
            trips: current.trips,
            route: { distanceMeters: route.distanceMeters },
            origin: {
              floorNo: current.origin.floorNo,
              elevatorType: current.origin.elevatorType,
            },
            destination: {
              floorNo: current.destination.floorNo,
              elevatorType: current.destination.elevatorType,
            },
          },
        },
        tx,
      );
    });
  }

  return {
    ctx,
    calculate,
    calculateSubtotal,
    fetchMock,
    findCandidates,
    successfulRoute,
  };
}

describe('Furniture Moving routing and pricing contract', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('routes verified Single Trip facts and calculates the pre-tax subtotal with the actual pricing service', async () => {
    const f = setupFurniturePricingIntegration();

    const result = await f.calculateSubtotal();

    expect(f.fetchMock).toHaveBeenCalledTimes(1);
    const [url] = f.fetchMock.mock.calls[0]!;
    expect(url instanceof URL ? url.href : url).toContain(
      '36.3,33.5;36.3,33.6',
    );
    expect(f.ctx.dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(f.ctx.geography.resolveOwnedCoveredAddress).toHaveBeenCalledTimes(4);
    expect(f.calculate).toHaveBeenCalledTimes(1);
    expect(f.findCandidates).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      serviceSlug: ServiceSlug.FURNITURE_MOVING,
      breakdown: {
        currencyCode: 'SYP',
        tripCount: 1,
        subtotal: '2500.00',
        charges: expect.arrayContaining([
          expect.objectContaining({ rateType: 'FURNITURE_TRIP_BASE' }),
          expect.objectContaining({ rateType: 'TRANSPORT_DISTANCE' }),
          expect.objectContaining({ rateType: 'FLOOR_NONE' }),
        ]),
      },
    });
    expect(result.rateSources).toHaveLength(3);
    expect(f.ctx.order.status).toBe(OrderStatus.DRAFT);
    expect(f.ctx.order.version).toBe(5);
    expect(f.ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('does not calculate a price when the routing service cannot find a road route', async () => {
    const f = setupFurniturePricingIntegration();
    f.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'NoRoute' }), { status: 200 }),
    );

    await expect(f.calculateSubtotal()).rejects.toMatchObject({
      code: 'ROUTE_NOT_FOUND',
    });
    expect(f.calculate).not.toHaveBeenCalled();
    expect(f.ctx.dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a draft changed while the road route was being calculated', async () => {
    const f = setupFurniturePricingIntegration();
    f.fetchMock.mockImplementationOnce(async () => {
      expect(f.ctx.manager.queryRunner.isTransactionActive).toBe(false);
      f.ctx.order.version = 6;
      return f.successfulRoute();
    });

    await expect(f.calculateSubtotal()).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });
    expect(f.calculate).not.toHaveBeenCalled();
  });

  it('does not substitute zero for missing approved tariffs', async () => {
    const f = setupFurniturePricingIntegration();
    f.findCandidates.mockResolvedValueOnce([]);

    await expect(f.calculateSubtotal()).rejects.toMatchObject({
      code: 'RATE_MISSING',
    });
    expect(f.ctx.order.status).toBe(OrderStatus.DRAFT);
    expect(f.ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });
});

describe('Customer order detail after DRAFT (CUS-015)', () => {
  it.each([
    {
      areaM2: 100,
      density: 'medium',
      estimatedQuantity: 16,
      selectedQuantity: 20,
      formulaVersion: 'box-count-v1',
    },
    {
      propertyType: 'OFFICE',
      roomsCount: 3,
      density: 'medium',
      estimatedQuantity: 10,
      selectedQuantity: 20,
      formulaVersion: 'box-count-v2',
    },
  ])(
    'restores a historical calculator snapshot without recalculating in draft and confirmed views (%o)',
    async (boxCalculator) => {
      const ctx = setup('BOX_RENTAL', true);
      const requestConfig = { schema_version: 1, boxCalculator };
      ctx.orders.findOne.mockResolvedValue({ ...ctx.order, requestConfig });
      ctx.boxes.findOneBy.mockResolvedValue({ quantity: 20 });
      expect(await ctx.service.getOrderDetails(identity, ORDER)).toMatchObject({
        boxCalculator,
      });
      ctx.orders.findOne.mockResolvedValue({
        ...ctx.order,
        requestConfig,
        status: OrderStatus.CONFIRMED,
      });
      expect(await ctx.service.getOrderDetails(identity, ORDER)).toMatchObject({
        requestDetails: { boxCalculator },
      });
    },
  );

  it('keeps the existing draft response unchanged on the public read path', async () => {
    const ctx = setupFurnitureQuote();
    expect(await ctx.service.getOrderDetails(identity, ORDER)).toEqual(
      await ctx.service.getDraftDetails(identity, ORDER),
    );
  });

  it.each([true, false])(
    'projects only the flag-enabled simulated storage milestone (%s)',
    async (enabled) => {
      const ctx = setup('FURNITURE_MOVING', enabled);
      const quoteId = '00000000-0000-4000-8000-000000000090';
      ctx.orders.findOne.mockResolvedValue({
        ...ctx.order,
        status: OrderStatus.COMPLETED,
        version: 9,
        acceptedQuoteId: quoteId,
        confirmedAt: now,
        completedAt: now,
        storageCompletedAt: null,
        requestConfig: {
          schema_version: 1,
          demoExecution: {
            source: 'DEVELOPMENT_SIMULATED',
            quoteId,
            status: OrderStatus.COMPLETED,
            orderVersion: 9,
            requiresReturnInspection: false,
            storageRequested: true,
            nextTransitionAt: null,
            storageSimulatedCompletedAt: now.toISOString(),
          },
        },
      });
      const result = await ctx.service.getOrderDetails(identity, ORDER);
      expect(result).toMatchObject({
        status: OrderStatus.COMPLETED,
        milestones: {
          completedAt: now.toISOString(),
          storageCompletedAt: enabled ? now.toISOString() : null,
        },
      });
      expect(JSON.stringify(result)).not.toMatch(
        /demoExecution|DEVELOPMENT_SIMULATED|storageCompletedBy|acceptedQuoteId/,
      );
      expect(ctx.orders.update).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'preserves the simulated storage milestone after closure (%s)',
    async (enabled) => {
      const ctx = setup('FURNITURE_MOVING', enabled);
      const quoteId = '00000000-0000-4000-8000-000000000090';
      ctx.orders.findOne.mockResolvedValue({
        ...ctx.order,
        status: OrderStatus.CLOSED,
        version: 10,
        acceptedQuoteId: quoteId,
        confirmedAt: now,
        completedAt: now,
        closedAt: new Date(now.getTime() + 15_000),
        storageCompletedAt: null,
        requestConfig: {
          schema_version: 1,
          demoExecution: {
            source: 'DEVELOPMENT_SIMULATED',
            quoteId,
            status: OrderStatus.CLOSED,
            orderVersion: 10,
            requiresReturnInspection: false,
            storageRequested: true,
            nextTransitionAt: null,
            closureEvaluatedAt: new Date(now.getTime() + 15_000).toISOString(),
            storageSimulatedCompletedAt: now.toISOString(),
          },
        },
      });
      const result = await ctx.service.getOrderDetails(identity, ORDER);
      expect(result).toMatchObject({
        status: OrderStatus.CLOSED,
        milestones: {
          completedAt: now.toISOString(),
          closedAt: new Date(now.getTime() + 15_000).toISOString(),
          storageCompletedAt: enabled ? now.toISOString() : null,
        },
      });
      expect(JSON.stringify(result)).not.toMatch(
        /demoExecution|closureEvaluatedAt|DEVELOPMENT_SIMULATED|storageCompletedBy|acceptedQuoteId/,
      );
      expect(ctx.orders.update).not.toHaveBeenCalled();
    },
  );

  it('reads actual saved trip count, stops and milestones without rechecking live draft eligibility', async () => {
    const ctx = setup('FURNITURE_MOVING');
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
      requestConfig: { schema_version: 1, inspectionRequested: true },
      confirmedAt: now,
      completedAt: null,
      warehouseId: 'staff-only',
      acceptedQuoteId: 'not-a-quote-view',
      storageCompletedBy: 'staff-only',
    });
    ctx.stops.find.mockResolvedValue([
      stop(OrderStopType.PICKUP, 2, moving, null),
      stop(OrderStopType.DROPOFF, 3, moving, DESTINATION_ADDRESS),
    ]);
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: 3,
    });
    const result = await ctx.service.getOrderDetails(identity, ORDER);

    expect(result).toMatchObject({
      status: OrderStatus.CONFIRMED,
      version: 5,
      stops: [
        {
          stopType: OrderStopType.PICKUP,
          addressId: null,
          snapshot: addressView,
        },
        { stopType: OrderStopType.DROPOFF, addressId: DESTINATION_ADDRESS },
      ],
      requestDetails: { inspectionRequested: true, tripCount: 3 },
      milestones: {
        confirmedAt: now.toISOString(),
        completedAt: null,
        closedAt: null,
        cancelledAt: null,
        storageCompletedAt: null,
      },
      allowedActions: [],
    });
    expect(result).not.toHaveProperty('requirements');
    expect(result).not.toHaveProperty('acceptedQuote');
    expect(result).not.toHaveProperty('invoiceSummary');
    expect(JSON.stringify(result)).not.toMatch(
      /internalNotes|privateField|requestConfig|warehouseId|acceptedQuoteId|storageCompletedBy|staff-only/,
    );
    expect(ctx.dataSource.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(ctx.orders.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ORDER, customerId: CUSTOMER } }),
    );
    expect(ctx.stops.find).toHaveBeenCalledWith({
      where: { orderId: ORDER },
      order: { sequenceNo: 'ASC', id: 'ASC' },
    });
    for (const repo of [ctx.boxes, ctx.property, ctx.transport]) {
      expect(repo.findOneBy).toHaveBeenCalledWith({ orderId: ORDER });
    }
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
    expect(ctx.catalog.reviewPackageEligibility).not.toHaveBeenCalled();
    expect(ctx.geography.resolveOwnedCoveredAddress).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it.each(
    Object.values(OrderStatus).filter((status) => status !== OrderStatus.DRAFT),
  )('returns a safe saved-request response for %s', async (status) => {
    const ctx = setup('FURNITURE_MOVING');
    ctx.orders.findOne.mockResolvedValue({ ...ctx.order, status });
    const result = await ctx.service.getOrderDetails(identity, ORDER);
    expect(result).toMatchObject({ status, stops: [], allowedActions: [] });
    expect(result).not.toHaveProperty('requirements');
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
  });

  it('rejects foreign or forbidden reads before reading any order children', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.service.getOrderDetails(identity, ORDER),
    ).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    ctx.roles.getPermissionScope.mockResolvedValueOnce(null);
    await expect(
      ctx.service.getOrderDetails(identity, ORDER),
    ).rejects.toMatchObject({
      code: 'ORDER_ACCESS_DENIED',
    });
    expect(ctx.orders.findOne).toHaveBeenCalledTimes(1);
    expect(ctx.stops.find).not.toHaveBeenCalled();
    expect(ctx.transport.findOneBy).not.toHaveBeenCalled();
    expect(ctx.geography.projectDraftAddressSnapshot).not.toHaveBeenCalled();
  });

  it('fails closed instead of leaking invalid persisted address snapshots', async () => {
    const ctx = setup();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
    });
    ctx.stops.find.mockResolvedValue([stop(OrderStopType.PICKUP, 2)]);
    ctx.geography.projectDraftAddressSnapshot.mockReturnValue({
      ...addressView,
      latitude: 200,
      privateField: 'never return',
    });
    await expect(
      ctx.service.getOrderDetails(identity, ORDER),
    ).rejects.toThrow();
  });
});

describe('Orders-owned QuoteOrderReader boundary', () => {
  const originStopId = '00000000-0000-4000-8000-000000000010';
  const destinationStopId = '00000000-0000-4000-8000-000000000011';
  const command = { identity, orderId: ORDER, expectedVersion: 5 };

  function readerFixture(demoEnabled = false) {
    const ctx = setupFurnitureQuote(demoEnabled);
    ctx.stops.find.mockResolvedValue([
      { ...ctx.pickup, id: originStopId },
      { ...ctx.dropoff, id: destinationStopId },
    ]);
    const reader = new OrderQuoteReader(
      ctx.service,
      ctx.dataSource as unknown as DataSource,
    );
    return { ...ctx, reader };
  }

  it.each([false, true])(
    'requires the storage configuration for the customer quote only when enabled (%s)',
    async (enabled) => {
      const ctx = readerFixture(enabled);
      const storage = {
        storageStartDate: '2026-12-10',
        storageEndDate: '2026-12-12',
      };
      Object.assign(ctx.order.requestConfig, {
        schema_version: 2,
        temporaryStorage: { requested: true, ...storage },
      });
      if (enabled)
        await expect(ctx.reader.readIssuable(command)).resolves.toMatchObject({
          storage: { ...storage, storageDays: 2 },
        });
      else
        await expect(ctx.reader.readIssuable(command)).rejects.toMatchObject({
          code: 'MANUAL_PRICE_REQUIRED',
        });
    },
  );

  const assessmentRequestId = '00000000-0000-4000-8000-000000000099';
  function inspectionFixture(enabled = true) {
    const ctx = readerFixture(enabled);
    Object.assign(ctx.order.requestConfig, { inspectionRequested: true });
    ctx.transport.findOneBy.mockResolvedValue({
      transportMode: 'TRIP_BASED',
      tripCount: null,
    });
    // In-memory repository emulates successful compare-and-set writes, so
    // the same Orders reader can validate the persisted result on acceptance.
    ctx.orders.update.mockImplementation(async (_criteria, patch) => {
      Object.assign(ctx.order, patch);
      return { affected: 1 };
    });
    ctx.transport.update.mockImplementation(async (_criteria, patch) => {
      ctx.transport.findOneBy.mockResolvedValue({
        transportMode: 'TRIP_BASED',
        ...patch,
      });
      return { affected: 1 };
    });
    return ctx;
  }

  it.each([false, true])(
    'persists one inspection request (storage=%s), prices the trusted result and reuses it for acceptance without exposing the marker',
    async (withStorage) => {
      const ctx = inspectionFixture();
      const storage = {
        storageStartDate: '2026-12-10',
        storageEndDate: '2026-12-12',
      };
      if (withStorage)
        Object.assign(ctx.order.requestConfig, {
          schema_version: 2,
          temporaryStorage: { requested: true, ...storage },
        });
      const manager = ctx.manager as unknown as EntityManager;
      await expect(ctx.reader.readIssuable(command)).rejects.toMatchObject({
        code: 'ASSESSMENT_REQUIRED',
      });
      const request = () =>
        ctx.service.requestFurnitureAssessment(
          identity,
          ORDER,
          5,
          delivery,
          assessmentRequestId,
        );
      const pending = await request();
      expect(pending).toMatchObject({
        status: OrderStatus.AWAITING_INSPECTION,
        version: 6,
        requestDetails: { tripCount: null, inspectionRequested: true },
      });
      expect(JSON.stringify(pending)).not.toContain('DEVELOPMENT_SIMULATED');
      expect(await request()).toEqual(pending);
      expect(ctx.history.insert).toHaveBeenCalledTimes(1);
      expect(ctx.audit.appendDraftAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ORDER_ASSESSMENT_REQUESTED' }),
        manager,
      );

      const pendingCommand = { ...command, expectedVersion: 6 };
      const job = { orderId: ORDER, customerId: CUSTOMER, expectedVersion: 6 };
      await expect(
        ctx.reader.readIssuable(pendingCommand),
      ).rejects.toMatchObject({ code: 'ASSESSMENT_REQUIRED' });
      await expect(
        ctx.service.markFurnitureQuoteIssued(
          identity,
          ORDER,
          6,
          assessmentRequestId,
          manager,
        ),
      ).rejects.toMatchObject({ code: 'ASSESSMENT_REQUIRED' });
      expect(ctx.transport.update).not.toHaveBeenCalled();
      ctx.order.updatedAt = new Date(Date.now() - 11_000);
      const projected = await ctx.reader.readDemoAssessment(job);
      expect(projected).toMatchObject({
        status: OrderStatus.AWAITING_INSPECTION,
        tripFlow: 'CONSULTATION',
        approvedTripCount: 2,
        assessmentRequestVersion: 6,
        ...(withStorage ? { storage: { ...storage, storageDays: 2 } } : {}),
      });
      expect(ctx.transport.update).not.toHaveBeenCalled();
      await expect(
        ctx.reader.markDemoAssessmentIssued(job, assessmentRequestId, manager),
      ).resolves.toBe(7);
      await expect(
        ctx.reader.markDemoAssessmentIssued(job, assessmentRequestId, manager),
      ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
      expect(ctx.history.insert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          actorType: 'SYSTEM',
          changedBy: null,
          actionCode: 'ASSESSMENT_RESULT_QUOTE_ISSUED',
        }),
      );
      expect(ctx.transport.update).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: ORDER }),
        { tripCount: 2 },
      );
      const after = await ctx.service.getOrderDetails(identity, ORDER);
      expect(after).toMatchObject({
        status: OrderStatus.AWAITING_APPROVAL,
        version: 7,
        requestDetails: { tripCount: 2 },
      });
      expect(JSON.stringify(after)).not.toContain('DEVELOPMENT_SIMULATED');
      expect(
        await ctx.service.getFurnitureMovingQuoteOrderFacts(
          identity,
          ORDER,
          7,
          manager,
          'quotes.accept',
        ),
      ).toMatchObject({
        status: OrderStatus.AWAITING_APPROVAL,
        tripFlow: 'CONSULTATION',
        approvedTripCount: 2,
        assessmentRequestVersion: 6,
        ...(withStorage ? { storage: { ...storage, storageDays: 2 } } : {}),
      });
      expect(ctx.audit.appendDraftAudit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'ORDER_ASSESSMENT_QUOTE_ISSUED',
          after: expect.objectContaining({
            approvedTripCount: 2,
            assessmentSource: 'DEVELOPMENT_SIMULATED',
          }),
        }),
        manager,
      );
    },
  );

  it('queues only persisted pending inspection references and refuses early/background mismatches', async () => {
    const ctx = inspectionFixture();
    const manager = ctx.manager as unknown as EntityManager;
    await ctx.service.requestFurnitureAssessment(
      identity,
      ORDER,
      5,
      undefined,
      assessmentRequestId,
    );
    const job = { orderId: ORDER, customerId: CUSTOMER, expectedVersion: 6 };
    ctx.order.updatedAt = new Date();
    await expect(ctx.reader.readDemoAssessment(job)).rejects.toMatchObject({
      code: 'ASSESSMENT_NOT_PENDING',
    });
    expect(ctx.transport.update).not.toHaveBeenCalled();
    expect(await ctx.service.listDemoAssessmentJobs()).toEqual([job]);
    expect(ctx.orders.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: OrderStatus.AWAITING_INSPECTION,
          requestConfig: expect.anything(),
          updatedAt: expect.anything(),
        }),
        select: { id: true, customerId: true, version: true },
        take: 20,
      }),
    );
    const disabled = inspectionFixture(false);
    expect(await disabled.service.listDemoAssessmentJobs()).toEqual([]);
    expect(disabled.orders.find).not.toHaveBeenCalled();
    await expect(
      disabled.service.lockDemoAssessmentQuoteFacts(manager, job),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_UNAVAILABLE' });
  });

  it('blocks disabled, unauthorized and incomplete inspection requests', async () => {
    const disabled = inspectionFixture(false);
    await expect(
      disabled.service.requestFurnitureAssessment(
        identity,
        ORDER,
        5,
        undefined,
        assessmentRequestId,
      ),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_UNAVAILABLE' });
    expect(disabled.orders.update).not.toHaveBeenCalled();
    const ctx = inspectionFixture();
    ctx.roles.lockPermissionScope.mockResolvedValueOnce(null);
    await expect(
      ctx.service.requestFurnitureAssessment(
        identity,
        ORDER,
        5,
        undefined,
        assessmentRequestId,
      ),
    ).rejects.toMatchObject({ code: 'ORDER_ACCESS_DENIED' });
    ctx.stops.find.mockResolvedValue([]);
    await expect(
      ctx.service.requestFurnitureAssessment(
        identity,
        ORDER,
        5,
        undefined,
        assessmentRequestId,
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_VALIDATION_FAILED' });
    expect(ctx.orders.update).not.toHaveBeenCalled();
  });

  it('rejects mismatched windows, stale versions and an untrusted pending inspection', async () => {
    const ctx = inspectionFixture();
    await expect(
      ctx.service.requestFurnitureAssessment(
        identity,
        ORDER,
        4,
        undefined,
        assessmentRequestId,
      ),
    ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
    await expect(
      ctx.service.requestFurnitureAssessment(
        identity,
        ORDER,
        5,
        returning,
        assessmentRequestId,
      ),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_WINDOW_INVALID' });
    expect(ctx.orders.update).not.toHaveBeenCalled();
    Object.assign(ctx.order, { status: OrderStatus.AWAITING_INSPECTION });
    await expect(ctx.reader.readIssuable(command)).rejects.toMatchObject({
      code: 'ASSESSMENT_REQUIRED',
    });
    expect(ctx.transport.update).not.toHaveBeenCalled();
  });

  it('authorizes the owner before replay without requiring an unchanged DRAFT or ready facts', async () => {
    const ctx = readerFixture();
    ctx.orders.findOne.mockResolvedValue({
      id: ORDER,
      customerId: CUSTOMER,
      status: OrderStatus.CONFIRMED,
      version: 6,
    });
    const manager = ctx.manager as unknown as EntityManager;
    expect(await ctx.reader.readOwned(ORDER, identity, manager)).toEqual({
      orderId: ORDER,
      customerId: CUSTOMER,
    });
    expect(ctx.roles.lockPermissionScope).toHaveBeenCalledWith(
      ctx.manager,
      5,
      'quotes.request',
    );
    expect(ctx.orders.findOne).toHaveBeenCalledWith({
      where: { id: ORDER, customerId: CUSTOMER },
      select: { id: true, customerId: true },
    });
    expect(ctx.stops.find).not.toHaveBeenCalled();
    expect(ctx.catalog.resolveDraftPolicy).not.toHaveBeenCalled();
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('collects the full proposed facts from existing validation and actual persisted stop IDs', async () => {
    const ctx = readerFixture();
    expect(await ctx.reader.readIssuable(command)).toEqual({
      orderId: ORDER,
      customerId: CUSTOMER,
      version: 5,
      status: OrderStatus.DRAFT,
      serviceId: 3,
      serviceSlug: ServiceSlug.FURNITURE_MOVING,
      submissionReady: true,
      tripFlow: 'SINGLE_TRIP',
      hasAdditionalServices: false,
      origin: {
        stopId: originStopId,
        latitude: 33.5,
        longitude: 36.3,
        floorNo: 0,
        elevatorType: 'NONE',
      },
      destination: {
        stopId: destinationStopId,
        latitude: 33.6,
        longitude: 36.3,
        floorNo: 2,
        elevatorType: 'NONE',
      },
      movingWindow: moving,
    });
    expect(ctx.dataSource.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(ctx.orders.findOne).toHaveBeenCalledWith({
      where: { id: ORDER, customerId: CUSTOMER },
      lock: { mode: 'pessimistic_write' },
    });
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('rechecks facts under the caller transaction rather than opening a nested transaction', async () => {
    const ctx = readerFixture();
    const manager = ctx.manager as unknown as EntityManager;
    await expect(
      ctx.reader.lockIssuable(command, manager),
    ).resolves.toMatchObject({
      orderId: ORDER,
      version: 5,
    });
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
    expect(ctx.catalog.resolveDraftPolicy).toHaveBeenCalledWith(
      3,
      null,
      manager,
      'write',
    );
  });

  it('fails closed on a missing owner or revoked quote permission', async () => {
    const ctx = readerFixture();
    const manager = ctx.manager as unknown as EntityManager;
    ctx.orders.findOne.mockResolvedValueOnce(null);
    await expect(
      ctx.reader.readOwned(ORDER, identity, manager),
    ).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    ctx.roles.lockPermissionScope.mockResolvedValueOnce(null);
    await expect(
      ctx.reader.readOwned(ORDER, identity, manager),
    ).rejects.toMatchObject({
      code: 'ORDER_ACCESS_DENIED',
    });
    expect(ctx.orders.findOne).toHaveBeenCalledTimes(1);
    expect(ctx.stops.find).not.toHaveBeenCalled();
  });

  it('rejects a stale version or progressed order for new quote issuance', async () => {
    const ctx = readerFixture();
    const manager = ctx.manager as unknown as EntityManager;
    await expect(
      ctx.reader.lockIssuable({ ...command, expectedVersion: 4 }, manager),
    ).rejects.toMatchObject({ code: 'ORDER_VERSION_CONFLICT' });
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
    });
    await expect(
      ctx.reader.lockIssuable(command, manager),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_QUOTABLE' });
    expect(ctx.stops.find).not.toHaveBeenCalled();
  });

  it('does not fabricate a stop identifier from a saved address ID', async () => {
    const ctx = readerFixture();
    ctx.stops.find.mockResolvedValue([ctx.pickup, ctx.dropoff]);
    await expect(ctx.reader.readIssuable(command)).rejects.toThrow(
      'Expected two distinct persisted Furniture Moving stops',
    );
  });

  it('permits a new quote for the unchanged pending unaccepted request', async () => {
    const ctx = readerFixture();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
      acceptedQuoteId: null,
    });
    await expect(ctx.reader.readIssuable(command)).resolves.toMatchObject({
      version: 5,
      status: OrderStatus.AWAITING_APPROVAL,
    });
  });

  it('starts demo execution only for an explicitly simulated confirmation', async () => {
    const ctx = readerFixture(true);
    const manager = ctx.manager as unknown as EntityManager;
    const quoteId = '00000000-0000-4000-8000-000000000090';
    const requestId = '00000000-0000-4000-8000-000000000099';
    const confirmedAt = new Date('2026-12-01T10:00:00Z');
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
      acceptedQuoteId: null,
    });
    const scope = {
      source: 'DEVELOPMENT_SIMULATED' as const,
      requiresReturnInspection: false,
      storageRequested: true,
    };
    const result = await ctx.service.markQuoteConfirmed(
      identity,
      ORDER,
      5,
      quoteId,
      confirmedAt,
      requestId,
      manager,
      scope,
    );
    expect(result).not.toHaveProperty('demoExecution');
    expect(ctx.orders.update).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        requestConfig: expect.objectContaining({
          demoExecution: {
            ...scope,
            quoteId,
            status: OrderStatus.CONFIRMED,
            orderVersion: 6,
            nextTransitionAt: '2026-12-01T10:00:15.000Z',
          },
        }),
      }),
    );
    const disabled = readerFixture();
    disabled.orders.findOne.mockResolvedValue({
      ...disabled.order,
      status: OrderStatus.AWAITING_APPROVAL,
      acceptedQuoteId: null,
    });
    await expect(
      disabled.service.markQuoteConfirmed(
        identity,
        ORDER,
        5,
        quoteId,
        confirmedAt,
        requestId,
        disabled.manager as unknown as EntityManager,
        scope,
      ),
    ).rejects.toMatchObject({ code: 'DEMO_CUSTOMER_FLOW_DISABLED' });
    expect(disabled.orders.update).not.toHaveBeenCalled();
  });

  it('confirms only the pending customer order and appends one versioned history and audit event', async () => {
    const ctx = readerFixture();
    const manager = ctx.manager as unknown as EntityManager;
    const quoteId = '00000000-0000-4000-8000-000000000090';
    const requestId = '00000000-0000-4000-8000-000000000099';
    const confirmedAt = new Date('2026-12-01T10:00:00Z');
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
      acceptedQuoteId: null,
    });
    await expect(
      ctx.service.markQuoteConfirmed(
        identity,
        ORDER,
        5,
        quoteId,
        confirmedAt,
        requestId,
        manager,
      ),
    ).resolves.toMatchObject({
      orderId: ORDER,
      status: OrderStatus.CONFIRMED,
      version: 6,
      acceptedQuoteId: quoteId,
    });
    expect(ctx.roles.lockPermissionScope).toHaveBeenCalledWith(
      ctx.manager,
      5,
      'quotes.accept',
    );
    expect(ctx.orders.update).toHaveBeenCalledWith(
      {
        id: ORDER,
        customerId: CUSTOMER,
        version: 5,
        status: OrderStatus.AWAITING_APPROVAL,
      },
      {
        status: OrderStatus.CONFIRMED,
        version: 6,
        acceptedQuoteId: quoteId,
        confirmedAt,
      },
    );
    expect(ctx.history.insert).toHaveBeenCalledWith({
      orderId: ORDER,
      fromStatus: OrderStatus.AWAITING_APPROVAL,
      toStatus: OrderStatus.CONFIRMED,
      orderVersion: 6,
      actorType: 'USER',
      changedBy: CUSTOMER,
      actionCode: 'QUOTE_ACCEPTED',
      reason: null,
    });
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ORDER_CONFIRMED',
        actorId: CUSTOMER,
        requestId,
        after: expect.objectContaining({
          status: OrderStatus.CONFIRMED,
          version: 6,
        }),
      }),
      manager,
    );
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.CONFIRMED,
      acceptedQuoteId: quoteId,
      version: 6,
    });
    await expect(
      ctx.service.markQuoteConfirmed(
        identity,
        ORDER,
        6,
        quoteId,
        confirmedAt,
        requestId,
        manager,
      ),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_QUOTABLE' });
    expect(ctx.history.insert).toHaveBeenCalledTimes(1);
  });

  it('records the initial transition with CAS, history and audit using the issuance manager', async () => {
    const ctx = readerFixture();
    const manager = ctx.manager as unknown as EntityManager;
    const requestId = '00000000-0000-4000-8000-000000000099';
    await expect(
      ctx.reader.markIssued({ ...command, requestId }, manager),
    ).resolves.toBe(6);
    expect(ctx.orders.update).toHaveBeenCalledWith(
      {
        id: ORDER,
        customerId: CUSTOMER,
        status: OrderStatus.DRAFT,
        version: 5,
      },
      { status: OrderStatus.AWAITING_APPROVAL, version: 6 },
    );
    expect(ctx.history.insert).toHaveBeenCalledWith({
      orderId: ORDER,
      fromStatus: OrderStatus.DRAFT,
      toStatus: OrderStatus.AWAITING_APPROVAL,
      orderVersion: 6,
      actorType: 'USER',
      changedBy: CUSTOMER,
      actionCode: 'QUOTE_ISSUED',
      reason: null,
    });
    expect(ctx.audit.appendDraftAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ORDER_QUOTE_ISSUED',
        actorId: CUSTOMER,
        requestId,
        before: expect.objectContaining({
          status: OrderStatus.DRAFT,
          version: 5,
        }),
        after: expect.objectContaining({
          status: OrderStatus.AWAITING_APPROVAL,
          version: 6,
        }),
      }),
      manager,
    );
    expect(ctx.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('does not write a duplicate transition when replacing a pending quote', async () => {
    const ctx = readerFixture();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
    });
    await expect(
      ctx.reader.markIssued(
        { ...command, requestId: ORDER },
        ctx.manager as unknown as EntityManager,
      ),
    ).resolves.toBe(5);
    expect(ctx.orders.update).not.toHaveBeenCalled();
    expect(ctx.history.insert).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('propagates the CAS conflict before appending history or audit', async () => {
    const ctx = readerFixture();
    ctx.orders.update.mockResolvedValue({ affected: 0 });
    await expect(
      ctx.reader.markIssued(
        { ...command, requestId: ORDER },
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });
    expect(ctx.history.insert).not.toHaveBeenCalled();
    expect(ctx.audit.appendDraftAudit).not.toHaveBeenCalled();
  });

  it('propagates audit failure to roll back the caller transaction', async () => {
    const ctx = readerFixture();
    ctx.audit.appendDraftAudit.mockRejectedValue(new Error('audit failed'));
    await expect(
      ctx.reader.markIssued(
        { ...command, requestId: ORDER },
        ctx.manager as unknown as EntityManager,
      ),
    ).rejects.toThrow('audit failed');
  });

  it('rejects a pending order that already has an accepted agreement', async () => {
    const ctx = readerFixture();
    ctx.orders.findOne.mockResolvedValue({
      ...ctx.order,
      status: OrderStatus.AWAITING_APPROVAL,
      acceptedQuoteId: ORDER,
    });
    await expect(ctx.reader.readIssuable(command)).rejects.toMatchObject({
      code: 'ORDER_NOT_QUOTABLE',
    });
    expect(ctx.stops.find).not.toHaveBeenCalled();
  });
});
