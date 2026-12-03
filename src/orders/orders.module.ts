import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { GeographyModule } from '../geography/geography.module.js';
import { OrdersGeographyAdapter } from './adapters/geography.adapter.js';
import { ORDER_GEOGRAPHY_PORT } from './services/order-geography.port.js';

import { OrderEntity } from './entities/order.entity.js';
import { OrderStopEntity } from './entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from './entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from './entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from './entities/order-transport-details.entity.js';
import { OrderStatusHistoryEntity } from './entities/order-status-history.entity.js';

@Module({
  imports: [
    GeographyModule,
    TypeOrmModule.forFeature([
      OrderEntity,
      OrderStopEntity,
      OrderBoxDetailsEntity,
      OrderPropertyDetailsEntity,
      OrderTransportDetailsEntity,
      OrderStatusHistoryEntity,
    ]),
  ],
  providers: [
    { provide: ORDER_GEOGRAPHY_PORT, useClass: OrdersGeographyAdapter },
  ],
  // Controller/OrdersService registration remains deferred until the other
  // integration ports and authorization/audit/idempotency contracts are ready.
})
export class OrdersModule {}
