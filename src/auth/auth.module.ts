import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { RedisModule } from '../redis/redis.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccessGuard } from './access.guard.js';
import { HttpRateLimiter } from './http-rate-limiter.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { JwtVerificationService } from './jwt-verification.service.js';

@Module({
  imports: [ConfigModule, RedisModule, RolesModule, UsersModule],
  providers: [
    JwtVerificationService,
    JwtAuthGuard,
    HttpRateLimiter,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [JwtVerificationService],
})
export class AuthModule {}
