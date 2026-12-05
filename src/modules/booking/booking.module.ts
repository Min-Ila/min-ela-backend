import { Module, type DynamicModule } from '@nestjs/common';
import { DemoCustomerFlowModule } from '../../demo/demo-customer-flow.module.js';
import { GeographyModule } from '../../geography/geography.module.js';
import { IdempotencyModule } from '../../idempotency/idempotency.module.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { QuotesModule } from '../quotes/quotes.module.js';
import { BookingController } from './booking.controller.js';
import { BookingService } from './booking.service.js';
import { DemoOrderExecutionWorker } from './demo-order-execution.worker.js';
import { DemoBookingResources } from './demo-booking-resources.js';

@Module({})
export class BookingModule {
  static forDemo(enabled: boolean): DynamicModule {
    return {
      module: BookingModule,
      ...(enabled
        ? {
            imports: [
              DemoCustomerFlowModule,
              GeographyModule,
              IdempotencyModule,
              OrdersModule,
              QuotesModule,
            ],
            controllers: [BookingController],
            providers: [
              BookingService,
              DemoBookingResources,
              DemoOrderExecutionWorker,
            ],
          }
        : {}),
    };
  }
}
