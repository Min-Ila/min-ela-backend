import { Global, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthModule } from '../auth/auth.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { UsersModule } from '../users/users.module.js';
import { AddressesService } from './services/addresses.service.js';
import { AreasService } from './services/areas.service.js';
import { CoverageService } from './services/coverage.service.js';
import { DeliveryZonesService } from './services/delivery-zones.service.js';
import { GeographyAccessService } from './services/geography-access.service.js';
import { GovernoratesService } from './services/governorates.service.js';
import { RoutingService } from './services/routing.service.js';
import { GeographicValidator } from './validators/geographic.validator.js';
import { GeographyModule } from './geography.module.js';

vi.mock('../users/users.module.js', async () => {
  const { Module } = await import('@nestjs/common');
  class UsersModule {}
  Module({})(UsersModule);
  return { UsersModule };
});

vi.mock('../redis/redis.service.js', () => ({
  RedisService: class RedisService {},
}));
@Global()
@Module({
  providers: [
    {
      provide: getDataSourceToken(),
      useValue: {
        options: { type: 'postgres' },
        entityMetadatas: [],
        getRepository: vi.fn(() => ({})),
      },
    },
  ],
  exports: [getDataSourceToken()],
})
class TestDataSourceModule {}

@Module({})
class TestUsersModule {}

@Module({})
class TestAuthModule {}

@Module({})
class TestRolesModule {}

@Injectable()
class PricingModuleProbe {
  constructor(readonly deliveryZones: DeliveryZonesService) {}
}

@Module({
  imports: [GeographyModule],
  providers: [PricingModuleProbe],
})
class PricingModuleProbeModule {}

describe('GeographyModule public service contracts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows a consuming module to inject DeliveryZonesService', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TestDataSourceModule, PricingModuleProbeModule],
    })
      .overrideModule(AuthModule)
      .useModule(TestAuthModule)
      .overrideModule(UsersModule)
      .useModule(TestUsersModule)
      .overrideModule(RolesModule)
      .useModule(TestRolesModule)
      .overrideProvider(GeographyAccessService)
      .useValue({})
      .overrideProvider(GovernoratesService)
      .useValue({})
      .overrideProvider(AreasService)
      .useValue({})
      .overrideProvider(CoverageService)
      .useValue({})
      .overrideProvider(GeographicValidator)
      .useValue({})
      .overrideProvider(RoutingService)
      .useValue({})
      .overrideProvider(AddressesService)
      .useValue({})
      .compile();

    try {
      const consumer = moduleRef.get(PricingModuleProbe);
      expect(consumer.deliveryZones).toBeInstanceOf(DeliveryZonesService);
    } finally {
      await moduleRef.close();
    }
  });
});
