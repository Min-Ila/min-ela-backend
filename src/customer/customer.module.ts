import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { Auth0Module } from '../auth0/auth0.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { UsersModule } from '../users/users.module.js';
import { CustomerController } from './customer.controller.js';
import { CustomerService } from './customer.service.js';

@Module({
  imports: [
    AuditModule,
    Auth0Module,
    IdempotencyModule,
    OtpModule,
    RolesModule,
    UsersModule,
  ],
  controllers: [CustomerController],
  providers: [CustomerService],
})
export class CustomerModule {}
