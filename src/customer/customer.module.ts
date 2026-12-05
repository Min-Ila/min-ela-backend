import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { Auth0Module } from '../auth0/auth0.module.js';
import { GeographyModule } from '../geography/geography.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { UserEntity } from '../users/user.entity.js';
import { UsersModule } from '../users/users.module.js';
import { AdminCustomerDirectoryService } from './admin-customer-directory.service.js';
import { AdminCustomerDisclosureService } from './admin-customer-disclosure.service.js';
import { AdminCustomersController } from './admin-customers.controller.js';
import { CustomerController } from './customer.controller.js';
import { CustomerService } from './customer.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity]),
    AuditModule,
    AuthModule,
    Auth0Module,
    GeographyModule,
    IdempotencyModule,
    OtpModule,
    RolesModule,
    UsersModule,
  ],
  controllers: [CustomerController, AdminCustomersController],
  providers: [
    CustomerService,
    AdminCustomerDirectoryService,
    AdminCustomerDisclosureService,
  ],
})
export class CustomerModule {}
