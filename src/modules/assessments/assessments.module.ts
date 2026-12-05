import { Module, type DynamicModule } from '@nestjs/common';
import { DemoCustomerFlowModule } from '../../demo/demo-customer-flow.module.js';
import { QuotesModule } from '../quotes/quotes.module.js';
import { DemoAssessmentWorker } from './demo-assessment-worker.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { AssessmentsController } from './assessments.controller.js';

@Module({})
export class AssessmentsModule {
  static forDemo(enabled: boolean): DynamicModule {
    return {
      module: AssessmentsModule,
      ...(enabled
        ? {
            imports: [OrdersModule, QuotesModule, DemoCustomerFlowModule],
            controllers: [AssessmentsController],
            providers: [DemoAssessmentWorker],
          }
        : {}),
    };
  }
}
