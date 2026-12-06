import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DemoCustomerFlowModule } from '../../demo/demo-customer-flow.module.js';
import { AuditModule } from '../../audit/audit.module.js';
import { GeographyModule } from '../../geography/geography.module.js';
import { IdempotencyModule } from '../../idempotency/idempotency.module.js';
import { OrdersModule } from '../../orders/orders.module.js';
import { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { QuoteLineEntity } from './entities/quote-line.entity.js';
import { QuoteEntity } from './entities/quote.entity.js';
import { DevelopmentQuoteIssuancePolicy } from './development-quote-issuance-policy.js';
import {
  QUOTE_ISSUANCE_POLICY,
  QUOTE_ORDER_SOURCE,
} from './furniture-quote.contract.js';
import { FurnitureQuoteIssuance } from './furniture-quote-issuance.js';
import { OrderRecoveryController } from './controllers/order-recovery.controller.js';
import { QuotesController } from './controllers/quotes.controller.js';
import { OrderRecoveryService } from './services/order-recovery.service.js';
import { QuotesService } from './services/quotes.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([QuoteEntity, QuoteLineEntity]),
    OrdersModule,
    GeographyModule,
    PricingModule,
    AuditModule,
    DemoCustomerFlowModule,
    IdempotencyModule,
  ],
  controllers: [QuotesController, OrderRecoveryController],
  providers: [
    FurnitureQuoteIssuance,
    QuotesService,
    OrderRecoveryService,
    {
      provide: QUOTE_ORDER_SOURCE,
      useExisting: OrderQuoteReader,
    },
    {
      provide: QUOTE_ISSUANCE_POLICY,
      useClass: DevelopmentQuoteIssuancePolicy,
    },
  ],
  exports: [FurnitureQuoteIssuance, QuotesService],
})
export class QuotesModule {}
