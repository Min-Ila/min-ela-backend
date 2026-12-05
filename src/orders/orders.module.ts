import { DemoCustomerFlowModule } from '../demo/demo-customer-flow.module.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { GeographyModule } from '../geography/geography.module.js';
import { CatalogModule } from '../modules/catalog/catalog.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { UsersModule } from '../users/users.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';

import { OrdersController } from './controllers/orders.controller.js';
import { OrdersService } from './services/orders.service.js';
import { DemoOrderExecutionService } from './services/demo-order-execution.service.js';
import { OrderQuoteReader } from './services/order-quote-reader.js';

import { OrdersGeographyAdapter } from './adapters/geography.adapter.js';
import { OrdersCatalogAdapter } from './adapters/catalog.adapter.js';
import { OrdersAuditAdapter } from './adapters/audit.adapter.js';
import { OrdersDraftDeletionAdapter } from './adapters/draft-deletion.adapter.js';

import { ORDER_GEOGRAPHY_PORT } from './services/order-geography.port.js';
import { ORDER_CATALOG_PORT } from './services/order-catalog.port.js';
import { ORDER_AUDIT_PORT } from './services/order-audit.port.js';
import { ORDER_DRAFT_DELETION_PORT } from './services/order-draft-deletion.port.js';

import { OrderEntity } from './entities/order.entity.js';
import { OrderStopEntity } from './entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from './entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from './entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from './entities/order-transport-details.entity.js';
import { OrderStatusHistoryEntity } from './entities/order-status-history.entity.js';

@Module({
  imports: [
    DemoCustomerFlowModule,
    GeographyModule,
    CatalogModule,
    AuditModule,
    UsersModule,
    RolesModule,
    IdempotencyModule,

    TypeOrmModule.forFeature([
      OrderEntity,
      OrderStopEntity,
      OrderBoxDetailsEntity,
      OrderPropertyDetailsEntity,
      OrderTransportDetailsEntity,
      OrderStatusHistoryEntity,
    ]),
  ],

  controllers: [OrdersController],

  providers: [
    OrdersService,
    DemoOrderExecutionService,
    OrderQuoteReader,
    {
      provide: ORDER_GEOGRAPHY_PORT,
      useClass: OrdersGeographyAdapter,
    },
    {
      provide: ORDER_CATALOG_PORT,
      useClass: OrdersCatalogAdapter,
    },
    {
      provide: ORDER_AUDIT_PORT,
      useClass: OrdersAuditAdapter,
    },
    {
      provide: ORDER_DRAFT_DELETION_PORT,
      useClass: OrdersDraftDeletionAdapter,
    },
  ],
  exports: [OrdersService, OrderQuoteReader, DemoOrderExecutionService],
})
export class OrdersModule {}
