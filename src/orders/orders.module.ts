import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { GeographyModule } from '../geography/geography.module.js';
import { CatalogModule } from '../modules/catalog/catalog.module.js';

import { OrdersGeographyAdapter } from './adapters/geography.adapter.js';
import { OrdersCatalogAdapter } from './adapters/catalog.adapter.js';

import { ORDER_GEOGRAPHY_PORT } from './services/order-geography.port.js';
import { ORDER_CATALOG_PORT } from './services/order-catalog.port.js';

import { OrderEntity } from './entities/order.entity.js';
import { OrderStopEntity } from './entities/order-stop.entity.js';
import { OrderBoxDetailsEntity } from './entities/order-box-details.entity.js';
import { OrderPropertyDetailsEntity } from './entities/order-property-details.entity.js';
import { OrderTransportDetailsEntity } from './entities/order-transport-details.entity.js';
import { OrderStatusHistoryEntity } from './entities/order-status-history.entity.js';

@Module({
  imports: [
    GeographyModule,
    CatalogModule,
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
    {
      provide: ORDER_GEOGRAPHY_PORT,
      useClass: OrdersGeographyAdapter,
    },
    {
      provide: ORDER_CATALOG_PORT,
      useClass: OrdersCatalogAdapter,
    },
  ],
})
export class OrdersModule {}