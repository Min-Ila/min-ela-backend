import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { UsersModule } from '../users/users.module.js';
import { RolesModule } from '../roles/roles.module.js';

import { GovernoratesController } from './controllers/governorates.controller.js';
import { AdminGovernoratesController } from './controllers/admin-governorates.controller.js';
import { DeliveryZonesController } from './controllers/delivery-zones.controller.js';
import { AreasController } from './controllers/areas.controller.js';
import { AdminAreasController } from './controllers/admin-areas.controller.js';
import { LocationsController } from './controllers/locations.controller.js';
import { AddressesController } from './controllers/addresses.controller.js';

import { Governorate } from './entities/governorate.entity.js';
import { DeliveryZone } from './entities/delivery-zone.entity.js';
import { Area } from './entities/area.entity.js';
import { Address } from './entities/address.entity.js';

import { GovernoratesService } from './services/governorates.service.js';
import { DeliveryZonesService } from './services/delivery-zones.service.js';
import { AreasService } from './services/areas.service.js';
import { CoverageService } from './services/coverage.service.js';
import { RoutingService } from './services/routing.service.js';
import { AddressesService } from './services/addresses.service.js';
import { AdminAddressReader } from './services/admin-address-reader.js';
import { GeographyAccessService } from './services/geography-access.service.js';

import { GeographicValidator } from './validators/geographic.validator.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Governorate, DeliveryZone, Area, Address]),
    AuditModule,
    AuthModule,
    IdempotencyModule,
    UsersModule,
    RolesModule,
  ],

  controllers: [
    GovernoratesController,
    AdminGovernoratesController,
    DeliveryZonesController,
    AreasController,
    AdminAreasController,
    LocationsController,
    AddressesController,
  ],

  providers: [
    GovernoratesService,
    DeliveryZonesService,
    AreasService,
    CoverageService,
    GeographicValidator,
    RoutingService,
    AddressesService,
    AdminAddressReader,
    GeographyAccessService,
  ],
  exports: [
    AreasService,
    AddressesService,
    RoutingService,
    DeliveryZonesService,
    AdminAddressReader,
    GeographyAccessService,
  ],
})
export class GeographyModule {}
