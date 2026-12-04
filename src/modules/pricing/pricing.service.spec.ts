import { Module } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { ElevatorType } from '../../geography/constants/address.enums.js';
import { RedisService } from '../../redis/redis.service.js';
import type {
  CatalogPackageReadModel,
  CatalogReader,
} from '../catalog/catalog-reader.js';
import { ServiceComponentCode } from '../catalog/constants/service-component-code.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';
import { getCommercialRateRule } from './commercial-rate-rules.js';
import { PriceRate } from './entities/price-rate.entity.js';
import { PricingAdminQueries } from './pricing-admin-queries.js';
import { PricingRateCommands } from './pricing-rate-commands.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { PricingRateReader } from './pricing-rate-reader.js';
import { PricingTaxRateReader } from './pricing-tax-rate-reader.js';
import { PricingModule } from './pricing.module.js';
import { PricingService } from './pricing.service.js';
import type { PricingCalculationInput } from './pricing.service.js';
import { RATE_REGISTRY } from './rate-registry.js';
import type { RateType } from './rate-registry.js';
import type { RateCandidate } from './rate-resolver.js';

const asOf = new Date('2026-12-04T10:00:00.001Z');
const serviceId = 44;
const packageId = 55;
const ground = { floorNo: 0, elevatorType: ElevatorType.NONE };
const route = { distanceMeters: 10000 };
const timing = {
  mode: 'ESTIMATE',
  plannedDeliveryStart: new Date('2026-12-01T10:00:00Z'),
  agreedReturnWindowEnd: new Date('2026-12-02T10:00:00Z'),
} as const;
const pkg: CatalogPackageReadModel = {
  id: packageId,
  serviceId,
  code: 'HOME_MEDIUM',
  nameAr: '',
  nameEn: '',
  description: '',
  isActive: true,
  inspectionRequired: false,
  propertyCategory: null,
  minAreaM2: null,
  maxAreaM2: null,
  minRooms: null,
  maxRooms: null,
  includedBoxes: 20,
  includedRentalDays: 2,
  includedTrips: 2,
  includesPacking: true,
  includesDisassembly: true,
  includesAssembly: false,
  includesArrangement: false,
};
const furniture = {
  asOf,
  serviceId,
  serviceSlug: ServiceSlug.FURNITURE_MOVING,
  facts: {
    trips: { flow: 'SINGLE_TRIP', count: 1 },
    route,
    origin: ground,
    destination: ground,
  },
} as const satisfies PricingCalculationInput;
const box = {
  asOf,
  serviceId,
  serviceSlug: ServiceSlug.BOX_RENTAL,
  facts: { boxQuantity: 2, timing, routes: { delivery: route, return: route } },
} as const satisfies PricingCalculationInput;
const moving = {
  asOf,
  serviceId,
  serviceSlug: ServiceSlug.BOX_RENTAL_MOVING,
  facts: {
    ...box.facts,
    boxQuantity: 7,
    safeVehicleCapacity: 6,
    packingByCompany: false,
    routes: { delivery: route, moving: route, return: route },
  },
} as const satisfies PricingCalculationInput;
const full = {
  asOf,
  serviceId,
  serviceSlug: ServiceSlug.FULL_MOVING,
  facts: {
    packageId,
    boxQuantity: 0,
    billableRentalDays: 0,
    approvedTripCount: 1,
    route,
    origin: ground,
    destination: ground,
    selectedComponents: [],
  },
} as const satisfies PricingCalculationInput;

const amounts: Partial<Record<RateType, string>> = {
  FURNITURE_TRIP_BASE: '1000.0000',
  TRANSPORT_DISTANCE: '50.0000',
  TRANSPORT_MINIMUM: '500.0000',
  BOX_RENTAL_DAILY: '20.0000',
  BOX_DEPOSIT: '1500.0000',
  BOX_DAMAGE: '1000.0000',
  BOX_LOSS: '1500.0000',
  COMPANY_PACKING_PER_BOX: '100.0000',
  PACKAGE_BASE: '8000.0000',
  FULL_MOVING_EXTRA_BOX_DAY: '20.0000',
  FULL_MOVING_EXTRA_TRIP: '1000.0000',
  FULL_MOVING_ASSEMBLY: '500.0000',
  FLOOR_PASSENGER: '250.0000',
};

function candidate(
  rateType: RateType,
  overrides: Partial<RateCandidate> = {},
): RateCandidate {
  const { scope } = getCommercialRateRule(rateType);
  return {
    id: rateType + '-id',
    rateType,
    currencyCode: 'SYP',
    amount: amounts[rateType] ?? '0.0000',
    pricingUnit: RATE_REGISTRY[rateType].units[0],
    componentId: null,
    deliveryZoneId: null,
    packageId: scope === 'PACKAGE' ? packageId : null,
    serviceId: scope === 'SERVICE' ? serviceId : null,
    effectiveFrom: new Date(0),
    effectiveTo: null,
    ...overrides,
  };
}

function fixture(
  slug: PricingCalculationInput['serviceSlug'] = ServiceSlug.FURNITURE_MOVING,
) {
  const transactionManager = {} as EntityManager;
  const transaction = vi.fn(
    async (
      _isolation: string,
      callback: (manager: EntityManager) => Promise<unknown>,
    ) => callback(transactionManager),
  );
  const manager = { transaction } as unknown as EntityManager;
  const catalog = {
    findServiceById: vi
      .fn<CatalogReader['findServiceById']>()
      .mockResolvedValue({
        id: serviceId,
        slug,
        nameAr: '',
        nameEn: '',
        isActive: true,
      }),
    findPackageById: vi
      .fn<CatalogReader['findPackageById']>()
      .mockResolvedValue(pkg),
  };
  const reader = new PricingRateReader();
  const findCandidates = vi
    .spyOn(reader, 'findCandidates')
    .mockImplementation(async ({ rateTypes }) =>
      rateTypes.map((type) => candidate(type)),
    );
  const compatibility = new PricingRateCompatibility(
    catalog as unknown as CatalogReader,
  );
  return {
    transactionManager,
    transaction,
    catalog,
    findCandidates,
    service: new PricingService(
      manager,
      catalog as unknown as CatalogReader,
      reader,
      compatibility,
      new PricingTaxRateReader(),
    ),
  };
}

describe('PricingService', () => {
  it('uses one explicit instant and a repeatable-read transaction for Catalog and all tariff candidates', async () => {
    const f = fixture();
    const externalDate = new Date(asOf);
    f.catalog.findServiceById.mockImplementationOnce(async () => {
      externalDate.setTime(0);
      return {
        id: serviceId,
        slug: ServiceSlug.FURNITURE_MOVING,
        nameAr: '',
        nameEn: '',
        isActive: true,
      };
    });
    const result = await f.service.calculate({
      ...furniture,
      asOf: externalDate,
    });
    expect(f.transaction).toHaveBeenCalledExactlyOnceWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(f.catalog.findServiceById).toHaveBeenCalledExactlyOnceWith(
      serviceId,
      { manager: f.transactionManager },
    );
    expect(f.findCandidates).toHaveBeenCalledExactlyOnceWith(
      {
        rateTypes: ['FURNITURE_TRIP_BASE', 'TRANSPORT_DISTANCE'],
        serviceId,
        packageId: null,
        asOf,
      },
      f.transactionManager,
    );
    expect(result).toMatchObject({
      asOf: asOf.toISOString(),
      serviceSlug: ServiceSlug.FURNITURE_MOVING,
      breakdown: { subtotal: '1500.00' },
      rateSources: [
        {
          scope: 'SERVICE',
          priority: 4,
          rate: { id: 'FURNITURE_TRIP_BASE-id', amount: '1000.0000' },
        },
        {
          scope: 'GENERAL',
          priority: 6,
          rate: { id: 'TRANSPORT_DISTANCE-id' },
        },
      ],
    });
  });

  it('deduplicates floor tariff requests and preserves charge provenance for both sides', async () => {
    const f = fixture();
    const floor = { floorNo: 2, elevatorType: ElevatorType.PASSENGER };
    const result = await f.service.calculate({
      ...furniture,
      facts: { ...furniture.facts, origin: floor, destination: floor },
    });
    expect(f.findCandidates.mock.calls[0][0].rateTypes).toEqual([
      'FURNITURE_TRIP_BASE',
      'TRANSPORT_DISTANCE',
      'FLOOR_PASSENGER',
    ]);
    expect(result.breakdown.subtotal).toBe('2500.00');
  });

  it('uses the caller manager unchanged and separates the Box Rental deposit from service charges', async () => {
    const f = fixture(box.serviceSlug);
    const caller = {} as EntityManager;
    const result = await f.service.calculate(box, caller);
    expect(f.transaction).not.toHaveBeenCalled();
    expect(f.catalog.findServiceById).toHaveBeenCalledWith(serviceId, {
      manager: caller,
    });
    expect(f.findCandidates.mock.calls[0][1]).toBe(caller);
    expect(result.breakdown).toMatchObject({
      subtotal: '1040.00',
      requiredRefundableDeposit: { amount: '3000.00' },
      settlementTariffs: {
        damage: { rateId: 'BOX_DAMAGE-id' },
        loss: { rateId: 'BOX_LOSS-id' },
      },
    });
  });

  it.each([
    [false, '3140.00'],
    [true, '3840.00'],
  ] as const)(
    'loads optional company packing only when selected (%s)',
    async (packingByCompany, subtotal) => {
      const f = fixture(moving.serviceSlug);
      const result = await f.service.calculate({
        ...moving,
        facts: { ...moving.facts, packingByCompany },
      });
      expect(
        f.findCandidates.mock.calls[0][0].rateTypes.includes(
          'COMPANY_PACKING_PER_BOX',
        ),
      ).toBe(packingByCompany);
      expect(result.breakdown).toMatchObject({
        subtotal,
        tripsPerStage: 2,
        packing: { byCompany: packingByCompany },
      });
    },
  );

  it('uses Catalog package allowances and omits inapplicable Full Moving tariffs', async () => {
    const f = fixture(full.serviceSlug);
    const caller = {} as EntityManager;
    const result = await f.service.calculate(full, caller);
    expect(f.catalog.findPackageById).toHaveBeenCalledExactlyOnceWith(
      packageId,
      { manager: caller },
    );
    expect(f.findCandidates).toHaveBeenCalledExactlyOnceWith(
      {
        rateTypes: ['PACKAGE_BASE', 'TRANSPORT_DISTANCE'],
        serviceId,
        packageId,
        asOf,
      },
      caller,
    );
    expect(result.breakdown).toMatchObject({
      subtotal: '8500.00',
      requiredRefundableDeposit: null,
      package: { includedBoxes: 20 },
    });
  });

  it('resolves applicable Full Moving excess allowances, selected components and settlement tariffs', async () => {
    const f = fixture(full.serviceSlug);
    const result = await f.service.calculate({
      ...full,
      facts: {
        ...full.facts,
        boxQuantity: 25,
        billableRentalDays: 3,
        approvedTripCount: 3,
        selectedComponents: [
          ServiceComponentCode.PACKING,
          ServiceComponentCode.ASSEMBLY,
        ],
        depositApplicability: 'REQUIRED',
      },
    });
    expect(f.findCandidates.mock.calls[0][0].rateTypes).toEqual([
      'PACKAGE_BASE',
      'TRANSPORT_DISTANCE',
      'FULL_MOVING_EXTRA_BOX_DAY',
      'FULL_MOVING_EXTRA_TRIP',
      'FULL_MOVING_ASSEMBLY',
      'BOX_DEPOSIT',
      'BOX_DAMAGE',
      'BOX_LOSS',
    ]);
    expect(result.breakdown).toMatchObject({
      subtotal: '11700.00',
      requiredRefundableDeposit: { amount: '37500.00' },
    });
  });

  it('rejects inactive/mismatched service, invalid facts or wrong package ownership before retrieval', async () => {
    const f = fixture(full.serviceSlug);
    f.catalog.findPackageById.mockResolvedValueOnce({ ...pkg, serviceId: 99 });
    await expect(f.service.calculate(full)).rejects.toMatchObject({
      code: 'PACKAGE_OWNERSHIP_INVALID',
    });
    await expect(
      f.service.calculate({
        ...full,
        facts: { ...full.facts, boxQuantity: 1, billableRentalDays: 1 },
      }),
    ).rejects.toMatchObject({ code: 'DEPOSIT_APPLICABILITY_INVALID' });
    await expect(f.service.calculate(furniture)).rejects.toMatchObject({
      code: 'SERVICE_INVALID',
    });
    await expect(
      f.service.calculate({ ...full, asOf: new Date(NaN) }),
    ).rejects.toMatchObject({ code: 'RATE_AS_OF_INVALID' });
    expect(f.findCandidates).not.toHaveBeenCalled();
  });

  it.each([
    [[], 'RATE_MISSING'],
    [
      [
        candidate('FURNITURE_TRIP_BASE'),
        candidate('FURNITURE_TRIP_BASE', { id: 'duplicate' }),
      ],
      'RATE_AMBIGUOUS',
    ],
    [
      [candidate('FURNITURE_TRIP_BASE', { pricingUnit: 'PER_DAY' })],
      'RATE_UNIT_INCOMPATIBLE',
    ],
    [
      [candidate('FURNITURE_TRIP_BASE', { effectiveTo: new Date(0) })],
      'RATE_WINNER_INVALID',
    ],
    [
      [candidate('FURNITURE_TRIP_BASE', { serviceId: null })],
      'RATE_SCOPE_INCOMPATIBLE',
    ],
  ] as const)(
    'propagates resolver or compatibility failure %s',
    async (rows, code) => {
      const f = fixture();
      f.findCandidates.mockResolvedValue([
        ...rows,
        candidate('TRANSPORT_DISTANCE'),
      ]);
      await expect(f.service.calculate(furniture)).rejects.toMatchObject({
        code,
      });
    },
  );

  it('preserves explicit zero and sub-millisecond intervals from PostgreSQL', async () => {
    const f = fixture();
    const micros = BigInt(asOf.getTime()) * 1000n;
    f.findCandidates.mockResolvedValue([
      candidate('FURNITURE_TRIP_BASE', {
        amount: '0.0000',
        effectiveFrom: asOf,
        effectiveTo: asOf,
        effectiveMicros: { from: String(micros), to: String(micros + 1n) },
      }),
      candidate('TRANSPORT_DISTANCE', { amount: '0.0000' }),
    ]);
    await expect(f.service.calculate(furniture)).resolves.toMatchObject({
      breakdown: { subtotal: '0.00' },
    });
  });
});

describe('PricingRateReader', () => {
  it('retrieves one batch without filtering unit, amount, precedence or duplicates', async () => {
    const row = {
      ...candidate('TRANSPORT_DISTANCE'),
      fromMicros: '0',
      toMicros: null,
    };
    const query = {
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([row, row]),
    };
    const getRepository = vi
      .fn()
      .mockReturnValue({ createQueryBuilder: () => query });
    const manager = { getRepository } as unknown as EntityManager;
    const reader = new PricingRateReader();
    const candidates = await reader.findCandidates(
      { rateTypes: ['TRANSPORT_DISTANCE'], serviceId, packageId, asOf },
      manager,
    );
    expect(getRepository).toHaveBeenCalledExactlyOnceWith(PriceRate);
    expect(query.getRawMany).toHaveBeenCalledTimes(1);
    expect(query.andWhere).toHaveBeenCalledWith(
      expect.stringContaining(':asOf < rate.effectiveTo'),
      { asOf },
    );
    expect(query.andWhere.mock.calls.map(([sql]) => sql).join(' ')).not.toMatch(
      /pricingUnit|amount/i,
    );
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      amount: '50.0000',
      effectiveMicros: { from: '0', to: null },
    });
  });
});

const consumer = Symbol('pricing consumer');
@Module({
  imports: [PricingModule],
  providers: [
    {
      provide: consumer,
      inject: [PricingService],
      useFactory: (service: PricingService) => service,
    },
  ],
})
class ConsumerModule {}

function moduleBuilder(extraImports: Type<unknown>[] = []) {
  const config = {
    get: vi.fn(),
    getOrThrow: vi.fn((key: string) => {
      switch (key) {
        case 'HTTP_RATE_LIMIT_WINDOW_SECONDS':
          return 60;
        case 'OTP_HMAC_SECRET':
          return 'a'.repeat(64);
        case 'AUTH0_MANAGEMENT_AUDIENCE':
          return 'https://test.example/api/v2/';
        default:
          return 'test.example';
      }
    }),
  };
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        skipProcessEnv: true,
      }),
      TypeOrmModule.forRoot({ type: 'postgres', manualInitialization: true }),
      ConsumerModule,
      ...extraImports,
    ],
  })
    .overrideProvider(ConfigService)
    .useValue(config)
    .overrideProvider(RedisService)
    .useValue({});
}

describe('PricingModule', () => {
  it('compiles with the actual module imports and injects its single public provider into a consumer', async () => {
    const module = await moduleBuilder().compile();
    try {
      expect(
        module.select(ConsumerModule).get(consumer, { strict: true }),
      ).toBeInstanceOf(PricingService);
      expect(Reflect.getMetadata('exports', PricingModule)).toEqual([
        PricingService,
      ]);
      for (const token of [
        PricingRateReader,
        PricingTaxRateReader,
        PricingAdminQueries,
        PricingRateCommands,
        PricingRateCompatibility,
      ]) {
        expect(
          module.select(PricingModule).get(token, { strict: true }),
        ).toBeInstanceOf(token);
      }
    } finally {
      await module.close();
    }
  });

  it('cannot inject a private reader into an importing consumer', async () => {
    @Module({
      imports: [PricingModule],
      providers: [
        {
          provide: 'private-test',
          inject: [PricingRateReader],
          useFactory: (reader: PricingRateReader) => reader,
        },
      ],
    })
    class InvalidConsumerModule {}
    await expect(
      moduleBuilder([InvalidConsumerModule]).compile(),
    ).rejects.toThrow(/PricingRateReader/);
  });
});
