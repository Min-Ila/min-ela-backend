import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../../audit/audit.module.js';
import { IdempotencyModule } from '../../idempotency/idempotency.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PriceRate } from './entities/price-rate.entity.js';
import { TaxRate } from './entities/tax-rate.entity.js';
import { PricingAdminQueries } from './pricing-admin-queries.js';
import { PricingRateCommands } from './pricing-rate-commands.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { PricingAdminController } from './pricing-admin.controller.js';
import {
  PRICING_HTTP_ADMISSION,
  PricingAdminGuard,
} from './pricing-admin.guard.js';
import { PricingRateReader } from './pricing-rate-reader.js';
import { PricingTaxRateReader } from './pricing-tax-rate-reader.js';
import { PricingService } from './pricing.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([PriceRate, TaxRate]),
    CatalogModule,
    AuditModule,
    IdempotencyModule,
  ],
  controllers: [PricingAdminController],
  providers: [
    PricingAdminGuard,
    { provide: PRICING_HTTP_ADMISSION, useValue: false },
    PricingRateReader,
    PricingTaxRateReader,
    PricingAdminQueries,
    PricingRateCommands,
    PricingRateCompatibility,
    PricingService,
  ],
  exports: [PricingService],
})
export class PricingModule {}
