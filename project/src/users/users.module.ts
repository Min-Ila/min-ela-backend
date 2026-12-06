import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuditModule } from '../audit/audit.module.js';
import { Auth0Module } from '../auth0/auth0.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { ContactController } from './contact.controller.js';
import { ContactService } from './contact.service.js';
import { UserEntity } from './user.entity.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity]),
    AuditModule,
    Auth0Module,
    IdempotencyModule,
    OtpModule,
    RedisModule,
    RolesModule,
  ],

  controllers: [UsersController, ContactController],

  providers: [UsersService, ContactService],

  exports: [UsersService],
})
export class UsersModule {}
