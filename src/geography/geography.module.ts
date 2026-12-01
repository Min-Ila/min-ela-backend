import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { AdminGovernoratesController } from "./controllers/admin-governorates.controller.js";
import { GovernoratesController } from "./controllers/governorates.controller.js";
import { DeliveryZonesController } from "./controllers/delivery-zones.controller.js";
import { AreasController } from "./controllers/areas.controller.js";
import { AdminAreasController } from "./controllers/admin-areas.controller.js";

import { Area } from "./entities/area.entity.js";
import { Governorate } from "./entities/governorate.entity.js";
import { DeliveryZone } from "./entities/delivery-zone.entity.js";

import { GovernoratesService } from "./services/governorates.service.js";
import { DeliveryZonesService } from "./services/delivery-zones.service.js";
import { AreasService } from "./services/areas.service.js";
import { CoverageService } from "./services/coverage.service.js";
import { RoutingService } from "./services/routing.service.js";

import { GeographicValidator } from "./validators/geographic.validator.js";
import { LocationsController } from "./controllers/locations.controller.js";

@Module({
  imports: [TypeOrmModule.forFeature([Governorate, DeliveryZone, Area])],
  controllers: [
    GovernoratesController,
    AdminGovernoratesController,
    DeliveryZonesController,
    AreasController,
    AdminAreasController,
    LocationsController,
  ],
  providers: [
    GovernoratesService,
    DeliveryZonesService,
    AreasService,
    CoverageService,
    GeographicValidator,
    RoutingService,
  ],
})
export class GeographyModule {}
