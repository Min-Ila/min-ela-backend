import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ProviderOperationsModule } from '../auth/provider-operations/provider-operations.module.js';
import {
  StaffAuthController,
  StaffMfaController,
  StaffSessionController,
} from '../auth/staff-auth.controller.js';
import { StaffInteractiveAuth } from '../auth/staff-interactive-auth.js';
import { StaffProviderDrift } from '../auth/staff-security/staff-provider-drift.js';
import { StaffRecoveryEnrollment } from '../auth/staff-recovery-enrollment.js';
import { StaffMfaEnrollment } from '../auth/staff-mfa-enrollment.js';
import { StaffAuth0Module } from '../auth0/staff-auth0.module.js';
import { EmailModule } from '../email/email.module.js';
import { GeographyModule } from '../geography/geography.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { StaffRecordsModule } from '../staff-records/staff-records.module.js';
import { AdminInvitationsController } from './admin-invitations.controller.js';
import { AdminInvitations } from './admin-invitations.service.js';
import { StaffActivation } from './staff-activation.js';
import { StaffOnboardingCeremony } from './staff-onboarding-ceremony.js';
import { StaffOnboardingController } from './staff-onboarding.controller.js';

// Production route registration requires the separately authorized R0/R1 release.
@Module({
  imports: [
    AuditModule,
    AuthModule,
    StaffRecordsModule,
    StaffAuth0Module,
    ProviderOperationsModule,
    IdempotencyModule,
    EmailModule,
    InventoryModule,
    OtpModule,
  ],
  controllers: [
    StaffAuthController,
    StaffMfaController,
    StaffSessionController,
    StaffOnboardingController,
  ],
  providers: [
    StaffInteractiveAuth,
    StaffMfaEnrollment,
    StaffRecoveryEnrollment,
    StaffProviderDrift,
    StaffOnboardingCeremony,
    StaffActivation,
  ],
})
export class StaffIamModule {}

@Module({
  imports: [
    AuditModule,
    AuthModule,
    GeographyModule,
    InventoryModule,
    IdempotencyModule,
    ProviderOperationsModule,
  ],
  controllers: [AdminInvitationsController],
  providers: [AdminInvitations],
})
export class StaffInvitationsHttpModule {}
