import { Module, type DynamicModule } from '@nestjs/common';
import { DemoCustomerFlowModule } from '../../demo/demo-customer-flow.module.js';
import { GeographyModule } from '../../geography/geography.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AvailabilityController } from './availability.controller.js';
import { AvailabilityService } from './availability.service.js';

/** The default and production compositions never mount the demo route. */
@Module({})
export class SchedulingModule {
  static forDemo(enabled: boolean): DynamicModule {
    return {
      module: SchedulingModule,
      ...(enabled
        ? {
            imports: [DemoCustomerFlowModule, GeographyModule, CatalogModule],
            controllers: [AvailabilityController],
            providers: [AvailabilityService],
          }
        : {}),
    };
  }
}
