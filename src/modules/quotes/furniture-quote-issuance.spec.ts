import {
  prepareTaxCalculation,
  type TaxCalculationInput,
} from '../pricing/tax-calculator.js';
import { DevelopmentQuoteIssuancePolicy } from './development-quote-issuance-policy.js';
import { DEMO_SERVICE_TAX_CODE } from '../../demo/demo-tax-fixture.js';
import { ConfigService } from '@nestjs/config';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AuditService } from '../../audit/audit.service.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { ElevatorType } from '../../geography/constants/address.enums.js';
import type { RoutingService } from '../../geography/services/routing.service.js';
import {
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from '../../idempotency/idempotency-key.entity.js';
import { IdempotencyService } from '../../idempotency/idempotency.service.js';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';
import { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import type {
  BoxQuoteOrderFacts,
  FurnitureQuoteOrderFacts,
  FullMovingQuoteOrderFacts,
} from '../../orders/services/order-quote-reader.types.js';
import type { OrdersService } from '../../orders/services/orders.service.js';
import type {
  PricingCalculationResult,
  PricingService,
} from '../pricing/pricing.service.js';
import type {
  QuoteIssuancePolicy,
  QuoteOrderSource,
} from './furniture-quote.contract.js';
import { QuoteEntity } from './entities/quote.entity.js';
import { QuoteLineEntity } from './entities/quote-line.entity.js';
import { calculateFullMoving } from '../pricing/full-moving-calculator.js';
import { calculateBoxRental } from '../pricing/box-rental-calculator.js';
import { calculateBoxRentalMoving } from '../pricing/box-rental-moving-calculator.js';
import { RATE_REGISTRY, type RateType } from '../pricing/rate-registry.js';
import type { ResolvedRate } from '../pricing/rate-resolver.js';
import type { PricingCalculationInput } from '../pricing/pricing.service.js';
import { collectCustomerQuoteRoutes } from './box-quote-facts.js';
import { FurnitureQuoteIssuance } from './furniture-quote-issuance.js';
import { QuotesService } from './services/quotes.service.js';
import { QuoteStatus, QuoteType } from './quote.enums.js';

const customerId = '00000000-0000-4000-8000-000000000001';
const orderId = '00000000-0000-4000-8000-000000000002';
const requestId = '00000000-0000-4000-8000-000000000003';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const command = {
  identity,
  orderId,
  expectedVersion: 5,
  requestId,
  idempotencyKey: 'same-key',
};
const facts: FurnitureQuoteOrderFacts = {
  orderId,
  customerId,
  version: 5,
  status: OrderStatus.DRAFT,
  serviceId: 3,
  serviceSlug: 'furniture-moving',
  submissionReady: true,
  tripFlow: 'SINGLE_TRIP',
  hasAdditionalServices: false,
  origin: {
    stopId: '00000000-0000-4000-8000-000000000004',
    latitude: 33.5,
    longitude: 36.3,
    floorNo: 1,
    elevatorType: ElevatorType.NONE,
  },
  destination: {
    stopId: '00000000-0000-4000-8000-000000000005',
    latitude: 33.6,
    longitude: 36.3,
    floorNo: 2,
    elevatorType: ElevatorType.PASSENGER,
  },
  movingWindow: {
    startAt: '2098-12-01T10:00:00.000Z',
    endAt: '2098-12-01T12:00:00.000Z',
  },
};

function setup(replay: boolean = false, demoEnabled = true) {
  const asOf = new Date('2026-12-04T10:00:00Z');
  const quotes = {
    findOne: vi.fn().mockResolvedValue(null),
    findOneBy: vi.fn().mockResolvedValue(null),
    insert: vi.fn(),
  };
  const insertLines = vi.fn();
  const manager = {
    queryRunner: { isTransactionActive: true },
    query: vi.fn().mockResolvedValue([{ asOf }]),
    getRepository: vi.fn().mockImplementation((entity) => {
      if (entity !== QuoteEntity) throw new Error('Unexpected repository');
      return quotes;
    }),
    insert: insertLines,
  } as unknown as EntityManager;
  const dataSource = {
    transaction: vi.fn(
      async (
        first: string | ((manager: EntityManager) => Promise<unknown>),
        second?: (manager: EntityManager) => Promise<unknown>,
      ) => {
        const work = typeof first === 'function' ? first : second;
        if (!work) throw new Error('Missing transaction callback');
        return work(manager);
      },
    ),
  };
  const orders = {
    getOwnedQuoteOrderReference: vi
      .fn()
      .mockResolvedValue({ orderId, customerId }),
    getCustomerQuoteOrderFacts: vi.fn().mockResolvedValue(facts),
    markFurnitureQuoteIssued: vi.fn().mockResolvedValue(6),
  };
  // Compile-time compatibility and runtime use of the actual Orders provider.
  const source: QuoteOrderSource = new OrderQuoteReader(
    orders as unknown as OrdersService,
    dataSource as unknown as DataSource,
  );
  const idempotency = new IdempotencyService();
  const responseBody = { quoteId: 'previously-issued-quote', orderId };
  const begin = vi
    .spyOn(idempotency, 'begin')
    .mockImplementation(async (_manager, request) =>
      Object.assign(new IdempotencyKeyEntity(), {
        requestHash: request.requestHash,
        status: replay
          ? IdempotencyStatus.COMPLETED
          : IdempotencyStatus.IN_PROGRESS,
        userId: replay ? customerId : null,
        responseStatus: replay ? 201 : null,
        responseBody: replay ? responseBody : null,
      }),
    );
  const routing = {
    getRoute: vi.fn().mockRejectedValue(new Error('route unavailable')),
  };
  const pricing = { calculate: vi.fn(), calculateTax: vi.fn() };
  const complete = vi
    .spyOn(idempotency, 'complete')
    .mockResolvedValue(undefined);
  const policy = { resolve: vi.fn() } satisfies QuoteIssuancePolicy;
  const service = new FurnitureQuoteIssuance(
    dataSource as unknown as DataSource,
    source,
    routing as unknown as RoutingService,
    pricing as unknown as PricingService,
    policy,
    new AuditService(),
    idempotency,
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: demoEnabled }),
    ),
  );
  return {
    service,
    insertLines,
    orders,
    begin,
    routing,
    pricing,
    policy,
    responseBody,
    dataSource,
    manager,
    quotes,
    complete,
    asOf,
  };
}

function enableSuccessfulPricing(ctx: ReturnType<typeof setup>) {
  const asOf = ctx.asOf.toISOString();
  const floor = {
    floorNo: 0,
    billableFloors: 0,
    elevatorType: ElevatorType.NONE,
  };
  const priced: Extract<
    PricingCalculationResult,
    { serviceSlug: 'furniture-moving' }
  > = {
    serviceSlug: 'furniture-moving',
    asOf,
    rateSources: [
      {
        scope: 'SERVICE',
        priority: 4,
        rate: {
          id: 'test-rate',
          rateType: 'FURNITURE_TRIP_BASE',
          pricingUnit: 'PER_TRIP',
          amount: '1000.0000',
          currencyCode: 'SYP',
          serviceId: 3,
          packageId: null,
          deliveryZoneId: null,
          componentId: null,
          effectiveFrom: ctx.asOf,
          effectiveTo: null,
        },
      },
    ],
    breakdown: {
      service: { id: 3, slug: 'furniture-moving' },
      currencyCode: 'SYP',
      tripCount: 1,
      distance: { meters: '1000', kilometers: '1' },
      origin: floor,
      destination: floor,
      exactSubtotal: '1000',
      subtotal: '1000.00',
      charges: [
        {
          kind: 'TRIP_BASE',
          rateType: 'FURNITURE_TRIP_BASE',
          rateId: 'test-rate',
          pricingUnit: 'PER_TRIP',
          quantity: '1',
          appliedRate: '1000.0000',
          exactAmount: '1000',
        },
      ],
    },
  };
  ctx.routing.getRoute.mockResolvedValue({
    distanceMeters: 1000,
    durationSeconds: 100,
  });
  ctx.pricing.calculate.mockResolvedValue(priced);
  ctx.policy.resolve.mockResolvedValue({
    rounding: 'DEVELOPMENT_HALF_UP',
    expiresAt: new Date(ctx.asOf.getTime() + 300000),
    taxByChargeKind: {
      TRIP_BASE: { classification: 'NON_TAXABLE' },
      TEMPORARY_STORAGE: { classification: 'NON_TAXABLE' },
    },
  });
  ctx.pricing.calculateTax.mockImplementation(({ lines }) => ({
    currencyCode: 'SYP',
    asOf,
    lines,
  }));
}

function enableDemoTax(ctx: ReturnType<typeof setup>) {
  const policy = new DevelopmentQuoteIssuancePolicy(
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: true }),
    ),
  );
  ctx.policy.resolve.mockImplementation(policy.resolve.bind(policy));
  const rate = {
    id: 'demo-tax-rate',
    code: DEMO_SERVICE_TAX_CODE,
    ratePercent: '5.0000',
    fromMicros: '0',
    toMicros: null,
    hasEnd: false,
  };
  ctx.pricing.calculateTax.mockImplementation((input: TaxCalculationInput) =>
    prepareTaxCalculation(input).calculate([rate]),
  );
  return rate;
}

const storage = {
  storageStartDate: '2098-12-02',
  storageEndDate: '2098-12-05',
  storageDays: 3,
} as const;

describe('Box services: real Pricing calculators through quote issuance and consent', () => {
  const rentalWindow = {
    startAt: '2098-12-01T10:00:00.000Z',
    endAt: '2098-12-01T12:00:00.000Z',
  };
  const returnWindow = {
    startAt: '2098-12-06T08:00:00.000Z',
    endAt: '2098-12-06T10:00:00.000Z',
  };
  const base = {
    orderId,
    customerId,
    version: 5,
    status: OrderStatus.DRAFT as const,
    serviceId: 3,
    submissionReady: true as const,
    boxQuantity: 20,
    calculator: {
      propertyType: 'HOME' as const,
      roomsCount: 3,
      density: 'medium' as const,
      formulaVersion: 'box-count-v2' as const,
      estimatedQuantity: 14,
      selectedQuantity: 20,
    },
    delivery: facts.origin,
    collection: facts.destination,
    deliveryWindow: rentalWindow,
    returnWindow,
  };
  function rate(type: RateType, amount: string, service = false): ResolvedRate {
    return {
      scope: service ? 'SERVICE' : 'GENERAL',
      priority: service ? 4 : 6,
      rate: {
        id: type + '-id',
        rateType: type,
        pricingUnit: RATE_REGISTRY[type].units[0],
        currencyCode: 'SYP',
        serviceId: service ? 3 : null,
        packageId: null,
        componentId: null,
        deliveryZoneId: null,
        amount,
        effectiveFrom: new Date(0),
        effectiveTo: null,
      },
    };
  }
  it.each([true, false])(
    'prices a Full Moving package without charging included services twice (boxes=%s)',
    async (withBoxes) => {
      const ctx = setup();
      const pkg = {
        id: 1,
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
      const order: FullMovingQuoteOrderFacts = {
        orderId,
        customerId,
        version: 5,
        status: OrderStatus.DRAFT,
        serviceId: 3,
        serviceSlug: 'full-moving',
        submissionReady: true,
        package: pkg,
        selectedComponents: [],
        origin: facts.origin,
        destination: facts.destination,
        movingWindow: facts.movingWindow,
        rental: withBoxes
          ? {
              delivery: facts.origin,
              collection: facts.destination,
              deliveryWindow: rentalWindow,
              returnWindow,
            }
          : null,
      };
      ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue(order);
      ctx.routing.getRoute.mockResolvedValue({
        distanceMeters: 1000,
        durationSeconds: 100,
      });
      const packageRate = rate('PACKAGE_BASE', '5000.0000');
      const rates = {
        PACKAGE_BASE: {
          ...packageRate,
          scope: 'PACKAGE' as const,
          priority: 2,
          rate: { ...packageRate.rate, packageId: 1 },
        },
        TRANSPORT_DISTANCE: rate('TRANSPORT_DISTANCE', '50.0000'),
        FLOOR_NONE: rate('FLOOR_NONE', '500.0000', true),
        FLOOR_PASSENGER: rate('FLOOR_PASSENGER', '250.0000', true),
        BOX_DEPOSIT: rate('BOX_DEPOSIT', '1500.0000'),
        BOX_DAMAGE: rate('BOX_DAMAGE', '1000.0000'),
        BOX_LOSS: rate('BOX_LOSS', '1500.0000'),
      };
      ctx.pricing.calculate.mockImplementation(
        async (input: PricingCalculationInput) => {
          if (input.serviceSlug !== 'full-moving')
            throw new Error('Unexpected calculator');
          return {
            serviceSlug: input.serviceSlug,
            asOf: input.asOf.toISOString(),
            breakdown: calculateFullMoving({
              ...input.facts,
              service: { id: input.serviceId, slug: input.serviceSlug },
              package: pkg,
              rates,
            }),
            rateSources: Object.values(rates),
          };
        },
      );
      enableDemoTax(ctx);
      const issued = await ctx.service.issue(command);
      expect(ctx.routing.getRoute).toHaveBeenCalledTimes(1);
      const saved = ctx.quotes.insert.mock.calls[0][0];
      const savedLines = ctx.insertLines.mock.calls.find(
        ([entity]) => entity === QuoteLineEntity,
      )?.[1] as QuoteLineEntity[];
      expect(saved).toMatchObject({
        packageId: 1,
        packageSnapshot: { ...pkg, schema_version: 1 },
        pricingEngineVersion: 'full-moving-demo-v1',
        subtotal: '6050.0000',
        taxTotal: '302.5000',
        serviceTotal: '6352.5000',
        depositTotal: withBoxes ? '45000.0000' : '0.0000',
        grandTotal: withBoxes ? '51352.5000' : '6352.5000',
      });
      expect(
        savedLines
          .filter((line) => line.lineType === 'BASE')
          .map((line) => line.rateType),
      ).toEqual([
        'PACKAGE_BASE',
        'TRANSPORT_DISTANCE',
        'FLOOR_NONE',
        'FLOOR_PASSENGER',
      ]);
      expect(ctx.policy.resolve.mock.calls[0][0].chargeKinds).not.toContain(
        'BOX_DEPOSIT',
      );
      const manager = Object.assign({}, ctx.manager, {
        getRepository: (entity: unknown) =>
          entity === QuoteEntity
            ? {
                findOne: vi
                  .fn()
                  .mockResolvedValue({
                    ...saved,
                    expiresAt: new Date(issued.expiresAt),
                  }),
              }
            : { find: vi.fn().mockResolvedValue(savedLines) },
      }) as unknown as EntityManager;
      const service = new QuotesService(
        ctx.dataSource as unknown as DataSource,
        ctx.service,
        {} as OrderQuoteReader,
        new AuditService(),
      );
      const locked = {
        ...order,
        version: 6,
        status: OrderStatus.AWAITING_APPROVAL as const,
      };
      const consent = { ...command, expectedVersion: 6 };
      const quote = await service.lockFinalForAcceptance(
        manager,
        consent,
        locked,
        issued.quoteId,
        issued.requestHash,
      );
      const routes = await collectCustomerQuoteRoutes(
        locked,
        ctx.routing as unknown as RoutingService,
      );
      await expect(
        service.verifyAcceptancePrice(manager, consent, locked, quote, routes),
      ).resolves.toBeUndefined();
      await expect(
        service.lockFinalForAcceptance(
          manager,
          consent,
          {
            ...locked,
            package: { ...pkg, includedRentalDays: 8 },
          },
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_REQUEST_CHANGED' });
      rates.PACKAGE_BASE = {
        ...rates.PACKAGE_BASE,
        rate: { ...rates.PACKAGE_BASE.rate, amount: '6000.0000' },
      };
      await expect(
        service.verifyAcceptancePrice(manager, consent, locked, quote, routes),
      ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
    },
  );

  it.each([
    ['box-rental', false],
    ['box-rental', true],
    ['box-rental-moving', false],
    ['box-rental-moving', true],
  ] as const)(
    'issues and reprices %s (storage=%s) with refundable deposit excluded from service/tax',
    async (slug, withStorage) => {
      const ctx = setup();
      const box: BoxQuoteOrderFacts =
        slug === 'box-rental'
          ? {
              ...base,
              serviceSlug: slug,
              packingByCompany: false,
              ...(withStorage ? { storage } : {}),
            }
          : {
              ...base,
              serviceSlug: slug,
              packingByCompany: true,
              ...(withStorage ? { storage } : {}),
              origin: facts.origin,
              destination: facts.destination,
              movingWindow: {
                startAt: '2098-12-02T10:00:00.000Z',
                endAt: '2098-12-02T12:00:00.000Z',
              },
            };
      ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue(box);
      ctx.routing.getRoute.mockResolvedValue({
        distanceMeters: 1000,
        durationSeconds: 100,
      });
      const rates = {
        BOX_RENTAL_DAILY: rate('BOX_RENTAL_DAILY', '20.0000'),
        TRANSPORT_DISTANCE: rate('TRANSPORT_DISTANCE', '50.0000'),
        TRANSPORT_MINIMUM: rate('TRANSPORT_MINIMUM', '500.0000'),
        BOX_DEPOSIT: rate('BOX_DEPOSIT', '1500.0000'),
        BOX_DAMAGE: rate('BOX_DAMAGE', '1000.0000'),
        BOX_LOSS: rate('BOX_LOSS', '1500.0000'),
        COMPANY_PACKING_PER_BOX: rate(
          'COMPANY_PACKING_PER_BOX',
          '100.0000',
          true,
        ),
      };
      ctx.pricing.calculate.mockImplementation(
        async (input: PricingCalculationInput) => {
          if (input.serviceSlug === 'box-rental')
            return {
              serviceSlug: input.serviceSlug,
              asOf: input.asOf.toISOString(),
              breakdown: calculateBoxRental({
                ...input.facts,
                service: { id: input.serviceId, slug: input.serviceSlug },
                rates,
              }),
              rateSources: Object.values(rates),
            };
          if (input.serviceSlug === 'box-rental-moving')
            return {
              serviceSlug: input.serviceSlug,
              asOf: input.asOf.toISOString(),
              breakdown: calculateBoxRentalMoving({
                ...input.facts,
                service: { id: input.serviceId, slug: input.serviceSlug },
                rates,
              }),
              rateSources: Object.values(rates),
            };
          throw new Error('Unexpected calculator');
        },
      );
      const demoTaxRate = enableDemoTax(ctx);
      const issued = await ctx.service.issue(command);
      expect(ctx.routing.getRoute).toHaveBeenCalledTimes(
        slug === 'box-rental' ? 2 : 3,
      );
      const saved = ctx.quotes.insert.mock.calls[0][0];
      const savedLines = ctx.insertLines.mock.calls.find(
        ([entity]) => entity === QuoteLineEntity,
      )?.[1] as QuoteLineEntity[];
      const serviceAmount =
        (slug === 'box-rental' ? 3000 : 5500) + (withStorage ? 600 : 0);
      const taxTotal = serviceAmount * 0.05;
      const serviceTotal = (serviceAmount + taxTotal).toFixed(4);
      expect(saved).toMatchObject({
        subtotal: serviceAmount.toFixed(4),
        taxTotal: taxTotal.toFixed(4),
        serviceTotal,
        depositTotal: '30000.0000',
        grandTotal: (serviceAmount + taxTotal + 30000).toFixed(4),
        requestSnapshot: {
          box_quantity: 20,
          calculator: { estimatedQuantity: 14, selectedQuantity: 20 },
          base_order_version: 6,
        },
      });
      expect(savedLines.filter((line) => line.lineType === 'DEPOSIT')).toEqual([
        expect.objectContaining({
          lineTotal: '30000.0000',
          calculationSnapshot: expect.objectContaining({
            settlement_tariffs: expect.any(Object),
          }),
        }),
      ]);
      expect(ctx.policy.resolve.mock.calls[0][0].chargeKinds).not.toContain(
        'BOX_DEPOSIT',
      );
      expect(ctx.pricing.calculateTax.mock.calls[0][0].lines).toHaveLength(
        (slug === 'box-rental' ? 3 : 5) + (withStorage ? 1 : 0),
      );
      expect(
        savedLines.filter(
          (line) => line.descriptionSnapshot === 'Temporary storage',
        ),
      ).toEqual(
        withStorage
          ? [
              expect.objectContaining({
                lineType: 'BASE',
                sourceType: 'CODE',
                quantity: '3.0000',
                unitPrice: '200.0000',
                lineTotal: '600.0000',
                priceRateId: null,
              }),
            ]
          : [],
      );
      const savedQuote = { ...saved, expiresAt: new Date(issued.expiresAt) };
      const quoteRepo = { findOne: vi.fn().mockResolvedValue(savedQuote) };
      const lineRepo = { find: vi.fn().mockResolvedValue(savedLines) };
      const manager = Object.assign({}, ctx.manager, {
        getRepository: (entity: unknown) =>
          entity === QuoteEntity ? quoteRepo : lineRepo,
      }) as unknown as EntityManager;
      const service = new QuotesService(
        ctx.dataSource as unknown as DataSource,
        ctx.service,
        {} as OrderQuoteReader,
        new AuditService(),
      );
      const locked = {
        ...box,
        status: OrderStatus.AWAITING_APPROVAL as const,
        version: 6,
      };
      const consent = { ...command, expectedVersion: 6 };
      const quote = await service.lockFinalForAcceptance(
        manager,
        consent,
        locked,
        issued.quoteId,
        issued.requestHash,
      );
      const routes = await collectCustomerQuoteRoutes(
        locked,
        ctx.routing as unknown as RoutingService,
      );
      await expect(
        service.verifyAcceptancePrice(manager, consent, locked, quote, routes),
      ).resolves.toBeUndefined();
      demoTaxRate.ratePercent = '6.0000';
      await expect(
        service.verifyAcceptancePrice(manager, consent, locked, quote, routes),
      ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
      demoTaxRate.ratePercent = '5.0000';
      rates.BOX_DAMAGE = rate('BOX_DAMAGE', '1200.0000');
      await expect(
        service.verifyAcceptancePrice(manager, consent, locked, quote, routes),
      ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
      await expect(
        service.lockFinalForAcceptance(
          manager,
          consent,
          { ...locked, boxQuantity: 21 },
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_REQUEST_CHANGED' });
    },
  );
});

describe('Furniture quote issuance — Orders reader integration', () => {
  it('replays an authorized result without requiring an issuable draft or routing', async () => {
    const ctx = setup(true);
    ctx.orders.getCustomerQuoteOrderFacts.mockRejectedValue(
      new Error('order already progressed'),
    );
    expect(await ctx.service.issue(command)).toEqual(ctx.responseBody);
    expect(ctx.orders.getOwnedQuoteOrderReference).toHaveBeenCalledWith(
      identity,
      orderId,
      undefined,
      ctx.manager,
    );
    expect(ctx.begin).toHaveBeenCalledTimes(1);
    expect(ctx.orders.getCustomerQuoteOrderFacts).not.toHaveBeenCalled();
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
    expect(ctx.orders.markFurnitureQuoteIssued).not.toHaveBeenCalled();
  });

  it('revalidates the expected version and reads the exact trusted stop facts for a new attempt', async () => {
    const ctx = setup();
    await expect(ctx.service.issue(command)).rejects.toThrow(
      'route unavailable',
    );
    expect(ctx.orders.getCustomerQuoteOrderFacts).toHaveBeenCalledWith(
      identity,
      orderId,
      command.expectedVersion,
      ctx.manager,
    );
    expect(ctx.routing.getRoute).toHaveBeenCalledWith(
      facts.origin,
      facts.destination,
    );
    expect(ctx.pricing.calculate).not.toHaveBeenCalled();
  });

  it('blocks stale order facts before routing', async () => {
    const ctx = setup();
    ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
      ...facts,
      version: 6,
    });
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('blocks changed ownership between authorization and the initial facts read', async () => {
    const ctx = setup();
    ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
      ...facts,
      customerId: requestId,
    });
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'QUOTE_ORDER_INVALID',
    });
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('does not even look up a replay when ownership is denied', async () => {
    const ctx = setup(true);
    ctx.orders.getOwnedQuoteOrderReference.mockRejectedValue(
      new BusinessException('ORDER_NOT_FOUND', 'Order was not found', 404),
    );
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    expect(ctx.begin).not.toHaveBeenCalled();
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it('persists against the post-transition version and completes idempotency only after Orders marks issuance', async () => {
    const ctx = setup();
    enableSuccessfulPricing(ctx);
    const result = await ctx.service.issue(command);
    expect(result.baseOrderVersion).toBe(6);
    expect(ctx.quotes.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId,
        baseOrderVersion: 6,
        requestSnapshot: expect.objectContaining({ base_order_version: 6 }),
        requestHash: result.requestHash,
      }),
    );
    expect(ctx.manager.insert).toHaveBeenCalledWith(
      QuoteLineEntity,
      expect.any(Array),
    );
    expect(ctx.orders.markFurnitureQuoteIssued).toHaveBeenCalledWith(
      identity,
      orderId,
      5,
      requestId,
      ctx.manager,
    );
    expect(
      ctx.orders.markFurnitureQuoteIssued.mock.invocationCallOrder[0],
    ).toBeGreaterThan(ctx.quotes.insert.mock.invocationCallOrder[0]);
    expect(ctx.complete.mock.invocationCallOrder[0]).toBeGreaterThan(
      ctx.orders.markFurnitureQuoteIssued.mock.invocationCallOrder[0],
    );
  });

  it('rejects simulated storage outside the enabled customer flow before routing', async () => {
    const ctx = setup(false, false);
    ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue({
      ...facts,
      storage,
    });
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'MANUAL_PRICE_REQUIRED',
    });
    expect(ctx.routing.getRoute).not.toHaveBeenCalled();
  });

  it.each([
    ['SINGLE_TRIP', false],
    ['SINGLE_TRIP', true],
    ['CONSULTATION', false],
    ['CONSULTATION', true],
  ] as const)(
    'revalidates the %s issued request (storage=%s) and recalculates exact saved terms before accepting',
    async (tripFlow, withStorage) => {
      const ctx = setup();
      const baseFacts = { ...facts, ...(withStorage ? { storage } : {}) };
      const issuingFacts: FurnitureQuoteOrderFacts =
        tripFlow === 'CONSULTATION'
          ? {
              ...baseFacts,
              status: OrderStatus.AWAITING_INSPECTION,
              tripFlow,
              approvedTripCount: 2,
              assessmentRequestVersion: 5,
            }
          : baseFacts;
      ctx.orders.getCustomerQuoteOrderFacts.mockResolvedValue(issuingFacts);
      enableSuccessfulPricing(ctx);
      enableDemoTax(ctx);
      const job = { orderId, customerId, expectedVersion: 5 };
      const systemSource = {
        readDemoAssessment: vi.fn().mockResolvedValue(issuingFacts),
        lockDemoAssessment: vi.fn().mockResolvedValue(issuingFacts),
        markDemoAssessmentIssued: vi.fn().mockResolvedValue(6),
      };
      if (tripFlow === 'CONSULTATION') {
        await expect(ctx.service.issue(command)).rejects.toMatchObject({
          code: 'ASSESSMENT_REQUIRED',
        });
        expect(ctx.routing.getRoute).not.toHaveBeenCalled();
        // Route failure cannot commit the planned assessment or quote.
        ctx.routing.getRoute.mockRejectedValueOnce(
          new Error('route unavailable'),
        );
        await expect(
          ctx.service.issueAssessmentQuote(job, systemSource),
        ).rejects.toThrow('route unavailable');
        expect(systemSource.markDemoAssessmentIssued).not.toHaveBeenCalled();
        expect(ctx.quotes.insert).not.toHaveBeenCalled();
      }
      const issued =
        tripFlow === 'CONSULTATION'
          ? await ctx.service.issueAssessmentQuote(job, systemSource)
          : await ctx.service.issue(command);
      const saved = ctx.quotes.insert.mock.calls[0][0] as QuoteEntity;
      expect(saved.subtotal).toBe(withStorage ? '1600.0000' : '1000.0000');
      expect(saved.taxTotal).toBe(withStorage ? '80.0000' : '50.0000');
      expect(saved.grandTotal).toBe(withStorage ? '1680.0000' : '1050.0000');
      if (withStorage) {
        expect(saved.requestSnapshot.storage).toEqual(storage);
        expect(saved.componentsSnapshot.storage_terms).toMatchObject({
          billing_days: 3,
          initial_period: {
            start_date: storage.storageStartDate,
            end_date: storage.storageEndDate,
          },
          initial_total: { amount: '600.0000', currency_code: 'SYP' },
          pricing_provenance: { initial_total_source: 'DEVELOPMENT_SIMULATED' },
        });
      } else {
        expect(saved.componentsSnapshot).not.toHaveProperty('storage_terms');
      }
      if (tripFlow === 'CONSULTATION') {
        expect(saved.pricingEngineVersion).toBe('furniture-consultation-v1');
        expect(systemSource.markDemoAssessmentIssued).toHaveBeenCalledWith(
          job,
          expect.any(String),
          ctx.manager,
        );
        expect(ctx.orders.markFurnitureQuoteIssued).not.toHaveBeenCalled();
        expect(ctx.complete).not.toHaveBeenCalled();
        expect(ctx.manager.insert).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            action: 'QUOTE_ISSUED_FROM_ASSESSMENT',
            actorType: 'SYSTEM',
            actorId: null,
          }),
        );
        expect(saved.requestSnapshot).toMatchObject({
          trip_flow: 'CONSULTATION',
          approved_trip_count: 2,
          assessment_request_version: 5,
        });
        expect(ctx.pricing.calculate).toHaveBeenCalledWith(
          expect.objectContaining({
            facts: expect.objectContaining({
              trips: { flow: 'CONSULTATION', approvedCount: 2 },
            }),
          }),
          ctx.manager,
        );
      }
      const savedQuote = {
        ...saved,
        status: QuoteStatus.ACTIVE,
        quoteType: QuoteType.FINAL,
        expiresAt: new Date(issued.expiresAt),
      };
      const savedLines = vi
        .mocked(ctx.manager.insert)
        .mock.calls.find(
          ([entity]) => entity === QuoteLineEntity,
        )?.[1] as QuoteLineEntity[];
      expect(savedLines.length).toBeGreaterThan(0);
      const quoteRepository = {
        findOne: vi.fn().mockResolvedValue(savedQuote),
        update: vi.fn().mockResolvedValue({ affected: 1 }),
      };
      const lineRepository = { find: vi.fn().mockResolvedValue(savedLines) };
      const manager = {
        ...ctx.manager,
        getRepository: (entity: unknown) =>
          entity === QuoteEntity ? quoteRepository : lineRepository,
      } as unknown as EntityManager;
      const quotes = new QuotesService(
        ctx.dataSource as unknown as DataSource,
        ctx.service,
        {} as OrderQuoteReader,
        new AuditService(),
      );
      const acceptCommand = { ...command, expectedVersion: 6 };
      const locked = {
        ...issuingFacts,
        version: 6,
        status: OrderStatus.AWAITING_APPROVAL as const,
      };
      const route = { distanceMeters: 1000, durationSeconds: 100 };
      const quote = await quotes.lockFinalForAcceptance(
        manager,
        acceptCommand,
        locked,
        issued.quoteId,
        issued.requestHash,
      );
      await expect(
        quotes.verifyAcceptancePrice(
          manager,
          acceptCommand,
          locked,
          quote,
          route,
        ),
      ).resolves.toBeUndefined();

      if (withStorage) {
        const storageLine = savedLines.find(
          (line) => line.descriptionSnapshot === 'Temporary storage',
        );
        expect(savedLines).toContainEqual(
          expect.objectContaining({
            lineType: 'TAX',
            targetLineId: storageLine?.id,
            taxRateId: 'demo-tax-rate',
            lineTotal: '30.0000',
          }),
        );
        expect(savedLines).toContainEqual(
          expect.objectContaining({
            descriptionSnapshot: 'Temporary storage',
            quantity: '3.0000',
            lineTotal: '600.0000',
          }),
        );
        await expect(
          quotes.verifyAcceptancePrice(
            manager,
            acceptCommand,
            locked,
            {
              ...quote,
              componentsSnapshot: {
                ...quote.componentsSnapshot,
                storage_terms: {},
              },
            },
            route,
          ),
        ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
        await expect(
          quotes.lockFinalForAcceptance(
            manager,
            acceptCommand,
            {
              ...locked,
              storage: {
                ...storage,
                storageEndDate: '2098-12-06',
                storageDays: 4,
              },
            },
            issued.quoteId,
            issued.requestHash,
          ),
        ).rejects.toMatchObject({ code: 'QUOTE_REQUEST_CHANGED' });
      }

      // New line UUIDs are ignored; changed saved amounts or tariff provenance are not.
      lineRepository.find.mockResolvedValueOnce([
        { ...savedLines[0], unitPrice: '999.0000' },
      ]);
      await expect(
        quotes.verifyAcceptancePrice(
          manager,
          acceptCommand,
          locked,
          quote,
          route,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
      lineRepository.find.mockResolvedValueOnce([
        { ...savedLines[0], priceRateId: 'changed-rate' },
      ]);
      await expect(
        quotes.verifyAcceptancePrice(
          manager,
          acceptCommand,
          locked,
          quote,
          route,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_PRICE_CHANGED' });
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          locked,
          issued.quoteId,
          'b'.repeat(64),
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_REQUEST_CHANGED' });
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          { ...locked, origin: { ...locked.origin, floorNo: 10 } },
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_REQUEST_CHANGED' });
      quoteRepository.findOne.mockResolvedValueOnce({
        ...savedQuote,
        status: QuoteStatus.REJECTED,
      });
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          locked,
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_NOT_ACCEPTABLE' });
      quoteRepository.findOne.mockResolvedValueOnce({
        ...savedQuote,
        quoteType: QuoteType.ESTIMATE,
      });
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          locked,
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_NOT_ACCEPTABLE' });
      quoteRepository.findOne.mockResolvedValueOnce({
        ...savedQuote,
        expiresAt: ctx.asOf,
      });
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          locked,
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
      quoteRepository.findOne.mockResolvedValueOnce(null);
      await expect(
        quotes.lockFinalForAcceptance(
          manager,
          acceptCommand,
          locked,
          issued.quoteId,
          issued.requestHash,
        ),
      ).rejects.toMatchObject({ code: 'QUOTE_NOT_FOUND' });

      const accepted = await quotes.markAccepted(
        manager,
        quote,
        customerId,
        requestId,
        'DEVELOPMENT_SIMULATED',
      );
      expect(quoteRepository.update).toHaveBeenCalledWith(
        {
          id: issued.quoteId,
          orderId,
          status: QuoteStatus.ACTIVE,
          quoteType: QuoteType.FINAL,
        },
        expect.objectContaining({
          status: QuoteStatus.ACCEPTED,
          acceptedBy: customerId,
          acceptanceSnapshot: expect.objectContaining({
            consent: true,
            resource_confirmation: 'DEVELOPMENT_SIMULATED',
          }),
        }),
      );
      expect(accepted.agreementSummary).toMatchObject({
        grandTotal: saved.grandTotal,
        currencyCode: 'SYP',
      });
      expect(accepted.agreementSummary).not.toHaveProperty(
        'resource_confirmation',
      );
    },
  );

  it('fails closed when the tax policy has not classified a priced charge', async () => {
    const ctx = setup();
    enableSuccessfulPricing(ctx);
    ctx.policy.resolve.mockResolvedValue({
      rounding: 'DEVELOPMENT_HALF_UP',
      expiresAt: new Date(ctx.asOf.getTime() + 525600 * 60_000),
      taxByChargeKind: {
        TRIP_BASE: { classification: 'UNKNOWN' },
      },
    });

    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'QUOTE_TAX_POLICY_REQUIRED',
      status: 422,
    });

    expect(ctx.pricing.calculateTax).not.toHaveBeenCalled();
    expect(ctx.quotes.insert).not.toHaveBeenCalled();
    expect(ctx.manager.insert).not.toHaveBeenCalled();
    expect(ctx.orders.markFurnitureQuoteIssued).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
  });

  it('fails closed when the policy omits a priced charge kind', async () => {
    const ctx = setup();
    enableSuccessfulPricing(ctx);
    ctx.policy.resolve.mockResolvedValue({
      rounding: 'DEVELOPMENT_HALF_UP',
      expiresAt: new Date(ctx.asOf.getTime() + 525600 * 60_000),
      taxByChargeKind: {},
    });

    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'QUOTE_TAX_POLICY_REQUIRED',
      status: 422,
    });

    expect(ctx.pricing.calculateTax).not.toHaveBeenCalled();
    expect(ctx.quotes.insert).not.toHaveBeenCalled();
    expect(ctx.orders.markFurnitureQuoteIssued).not.toHaveBeenCalled();
  });

  it('fails issuance before idempotency completion if the transition returns a different version', async () => {
    const ctx = setup();
    enableSuccessfulPricing(ctx);
    ctx.orders.markFurnitureQuoteIssued.mockResolvedValue(5);
    await expect(ctx.service.issue(command)).rejects.toMatchObject({
      code: 'ORDER_VERSION_CONFLICT',
    });
    expect(ctx.complete).not.toHaveBeenCalled();
  });
});
