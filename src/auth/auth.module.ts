import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { AuditModule } from '../audit/audit.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccessGuard } from './access.guard.js';
import { AccountAccessService } from './account-access.service.js';
import { HttpRateLimiter } from './http-rate-limiter.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { JwtVerificationService } from './jwt-verification.service.js';
import { StaffSessionRevalidator } from './staff-session-revalidator.js';
import { StaffBrowserFlows } from './staff-browser-flows.js';
import { StaffSessions } from './staff-sessions.js';
import { StaffSecurityRecordsModule } from './staff-security/staff-security-records.module.js';
import {
  STAFF_TOTP_LIBRARY,
  StaffTotp,
  staffTotpLibrary,
} from './staff-security/staff-totp.js';

@Module({
  imports: [
    ConfigModule,
    AuditModule,
    IdempotencyModule,
    RedisModule,
    RolesModule,
    UsersModule,
    StaffSecurityRecordsModule,
  ],
  providers: [
    JwtVerificationService,
    JwtAuthGuard,
    AccountAccessService,
    StaffSessionRevalidator,
    StaffBrowserFlows,
    StaffSessions,
    StaffTotp,
    { provide: STAFF_TOTP_LIBRARY, useValue: staffTotpLibrary },
    HttpRateLimiter,
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [
    JwtVerificationService,
    StaffSessionRevalidator,
    StaffBrowserFlows,
    StaffSessions,
    StaffTotp,
    StaffSecurityRecordsModule,
    HttpRateLimiter,
  ],
})
export class AuthModule {}
