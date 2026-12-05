import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { ConfigModule } from '@nestjs/config';

import { validateEnv } from './config/env.validation.js';
import { DatabaseModule } from './database/database.module.js';
import { PermissionsModule } from './permissions/permissions.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RedisModule } from './redis/redis.module.js';
import { CustomerModule } from './customer/customer.module.js';
import { GeographyModule } from './geography/geography.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { AdminModule } from './admin/admin.module.js';
import { StaffOnboardingModule } from './staff-onboarding/bootstrap.service.js';
import { PricingModule } from './modules/pricing/pricing.module.js';
import { BoxCalculatorModule } from './orders/box-calculator/box-calculator.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { QuotesModule } from './modules/quotes/quotes.module.js';
import { isDemoCustomerFlowEnabled } from './demo/demo-customer-flow.policy.js';
import { AssessmentsModule } from './modules/assessments/assessments.module.js';
import { BookingModule } from './modules/booking/booking.module.js';
import { SchedulingModule } from './modules/scheduling/scheduling.module.js';

const rootConfig = ConfigModule.forRoot({
  isGlobal: true,
  validate: validateEnv,
  skipProcessEnv: true,
  ignoreEnvFile: process.env.NODE_ENV === 'test',
});

@Module({
  imports: [
    rootConfig,

    DatabaseModule,

    PermissionsModule,
    AuthModule,
    RedisModule,
    CustomerModule,
    GeographyModule,
    InventoryModule,
    FilesModule,
    CatalogModule,
    AdminModule,
    StaffOnboardingModule,
    OrdersModule,
    PricingModule,
    QuotesModule,
    // Wait for validated .env loading before deciding whether to mount CUS-023.
    rootConfig.then(() =>
      SchedulingModule.forDemo(isDemoCustomerFlowEnabled(process.env)),
    ),
    rootConfig.then(() =>
      BookingModule.forDemo(isDemoCustomerFlowEnabled(process.env)),
    ),
    rootConfig.then(() =>
      AssessmentsModule.forDemo(isDemoCustomerFlowEnabled(process.env)),
    ),
    rootConfig.then(() =>
      BoxCalculatorModule.forDemo(isDemoCustomerFlowEnabled(process.env)),
    ),
  ],
  controllers: [AppController],
})
export class AppModule {}
