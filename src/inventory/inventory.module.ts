import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WarehouseEntity } from './entities/warehouse.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([WarehouseEntity]),
  ],
})
export class InventoryModule {}