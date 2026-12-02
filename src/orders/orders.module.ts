import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { OrderEntity } from './entities/order.entity.js';
import { OrderStopEntity } from './entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from './entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from './entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from './entities/order-transport-details.entity.js';
import { OrderStatusHistoryEntity } from './entities/order-status-history.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrderEntity,
      OrderStopEntity,
      OrderBoxDetailsEntity,
      OrderPropertyDetailsEntity,
      OrderTransportDetailsEntity,
      OrderStatusHistoryEntity,
    ]),
  ],
})
export class OrdersModule {}
