import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module.js';
import { GeographyModule } from '../geography/geography.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { StaffRecordsModule } from '../staff-records/staff-records.module.js';
import { WarehouseEntity } from './entities/warehouse.entity.js';
import { WarehouseReferences } from './warehouse-references.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([WarehouseEntity]),
    AuditModule,
    GeographyModule,
    IdempotencyModule,
    StaffRecordsModule,
  ],
  // R7 and R8 controller registration remains closed.
  providers: [WarehouseReferences],
  exports: [WarehouseReferences],
})
export class InventoryModule {}
