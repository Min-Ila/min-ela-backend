import { Module, type DynamicModule } from '@nestjs/common';
import { DemoCustomerFlowModule } from '../../demo/demo-customer-flow.module.js';
import { CatalogModule } from '../../modules/catalog/catalog.module.js';
import { BoxCalculatorController } from './box-calculator.controller.js';
import { BoxCalculatorService } from './box-calculator.service.js';

/** Formula and physical constants are provisional, not Operations-approved. */
@Module({})
export class BoxCalculatorModule {
  static forDemo(enabled: boolean): DynamicModule {
    return {
      module: BoxCalculatorModule,
      ...(enabled
        ? {
            imports: [DemoCustomerFlowModule, CatalogModule],
            controllers: [BoxCalculatorController],
            providers: [BoxCalculatorService],
          }
        : {}),
    };
  }
}
