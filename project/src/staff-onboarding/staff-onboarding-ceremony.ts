import { createHash } from 'node:crypto';
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuditRequest } from '../audit/audit-event.js';
import { StaffRecoveryEnrollment } from '../auth/staff-recovery-enrollment.js';
import { AuditService } from '../audit/audit.service.js';
import {
  StaffBrowserFlows,
  type BoundStaffFlow,
} from '../auth/staff-browser-flows.js';
import {
  lockOpenStaffOnboarding,
  staffCeremonyAudit,
} from '../auth/staff-interactive-auth.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { AuthMfaFactorEntity } from '../auth/staff-security/auth-mfa-factor.entity.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from '../auth/staff-security/staff-transaction.js';
import { staffLoginLifetimeMs } from '../auth0/staff-auth0-oidc.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { StaffEmail } from '../email/email.module.js';
import { InternalStaffReceipts } from '../idempotency/internal-staff-receipts.js';
import { OtpService, type StaffContactOtp } from '../otp/otp.service.js';
import { InvitationCredentials } from './invitation-credentials.js';
import { StaffOnboardingEntity } from './staff-onboarding.entity.js';

export const STAFF_BOOTSTRAP_VERIFIER = Symbol('STAFF_BOOTSTRAP_VERIFIER');
export interface StaffBootstrapVerifier {
  verify(onboarding: StaffOnboardingEntity, token: string): boolean;
}

@Injectable()
export class StaffOnboardingCeremony {
  constructor(
    private readonly db: DataSource,
    private readonly flows: StaffBrowserFlows,
    private readonly credentials: InvitationCredentials,
    private readonly receipts: InternalStaffReceipts,
    private readonly otp: OtpService,
    private readonly email: StaffEmail,
    private readonly audit: AuditService,
    @Optional() private readonly recovery?: StaffRecoveryEnrollment,
    @Optional()
    @Inject(STAFF_BOOTSTRAP_VERIFIER)
    private readonly bootstrap?: StaffBootstrapVerifier,
  ) {}

  async accept(flow: BoundStaffFlow, token: string, request: AuditRequest) {
    const binding = this.credentials.parse(token);
    if (
      !binding ||
      flow.state.login ||
      flow.state.proven?.account ||
      (flow.state.invitation &&
        (flow.state.invitation.id !== binding.id ||
          flow.state.invitation.generation !== binding.generation))
    )
      throw new UnauthorizedException('Staff invitation is unavailable');

    const fingerprint = createHash('sha256')
      .update(JSON.stringify(['staff-acceptance.v1', flow.state.id, token]))
      .digest('hex');
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const row = await manager.findOne(StaffOnboardingEntity, {
        where: { ...binding, state: 'OPEN' },
        lock: { mode: 'pessimistic_write' },
      });
      const now = await staffDatabaseTime(manager);
      if (!row || now.getTime() >= flow.state.expiresAt)
        throw new UnauthorizedException('Staff invitation is unavailable');
      const receipt = {
        kind: 'invitation-acceptance',
        onboardingId: row.id,
        generation: row.generation,
        fingerprint,
        retainUntil: row.expiresAt,
      } as const;
      if (row.acceptedAt) {
        try {
          if (await this.receipts.readCommitted(manager, receipt)) {
            if (now >= row.expiresAt)
              throw new BusinessException(
                'INVITATION_EXPIRED',
                'Staff invitation has expired',
                HttpStatus.CONFLICT,
              );
            return;
          }
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
        }
        throw new UnauthorizedException('Staff invitation is unavailable');
      }
      if (
        !row.verifierDigest ||
        !row.verifierKeyVersion ||
        !(row.kind === 'INVITATION'
          ? this.credentials.verify(
              binding,
              row.verifierKeyVersion,
              row.verifierDigest,
              token,
            )
          : row.kind === 'BOOTSTRAP' && this.bootstrap?.verify(row, token))
      )
        throw new UnauthorizedException('Staff invitation is unavailable');
      if (now >= row.expiresAt)
        throw new BusinessException(
          'INVITATION_EXPIRED',
          'Staff invitation has expired',
          HttpStatus.CONFLICT,
        );
      await manager.update(StaffOnboardingEntity, row.id, {
        acceptedAt: now,
        verifierDigest: null,
        verifierKeyVersion: null,
        updatedAt: now,
      });
      const receiptId = await this.receipts.consume(manager, receipt);
      await this.audit.append(manager, {
        ...staffCeremonyAudit(receiptId, request),
        action: 'STAFF_INVITATION_ACCEPTED',
        entityType: 'staff_onboarding',
        entityId: row.id,
        afterValue: { outcome: 'ACCEPTED' },
      });
    });
    return flow.state.invitation
      ? flow
      : this.flows.change(flow, { invitation: binding }, true);
  }

  async view(flow: BoundStaffFlow) {
    const state = flow.state;
    let step: string;
    if (state.invitation) {
      step = await staffTransaction(this.db, async (manager) => {
        await lockAdminEligibility(manager);
        const reference = await manager.findOneBy(StaffOnboardingEntity, {
          id: state.invitation!.id,
          generation: state.invitation!.generation,
        });
        if (reference?.state === 'ACTIVATED') return 'ACTIVATED';
        const { row, now } = await lockOpenStaffOnboarding(
          manager,
          state,
          false,
        );
        if (!row.providerSubject) return 'PROVIDER_PENDING';
        if (!state.proven)
          return state.passwordReady ? 'SIGN_IN' : 'SET_PASSWORD';
        if (now.getTime() >= state.proven.startedAt + staffLoginLifetimeMs)
          return 'SIGN_IN';
        if (!row.emailVerifiedAt) return 'VERIFY_EMAIL';
        if (!row.phoneVerifiedAt) return 'VERIFY_PHONE';
        const factor = await manager.findOneBy(AuthMfaFactorEntity, {
          onboardingId: row.id,
          onboardingGeneration: row.generation,
          status: 'VERIFIED',
        });
        return factor ? 'ACTIVATE' : 'ENROLL_TOTP';
      });
    } else if (state.proven?.account?.recoveryMarkerId) {
      step = (await this.recovery?.view(flow)) ?? 'RECOVERY_REQUIRED';
    } else {
      step =
        state.proven?.account &&
        Date.now() < state.proven.startedAt + staffLoginLifetimeMs
          ? 'VERIFY_TOTP'
          : 'START';
    }
    return {
      step,
      expiresAt: new Date(state.expiresAt).toISOString(),
      csrfToken: this.flows.csrf(flow),
    };
  }

  async send(flow: BoundStaffFlow, purpose: StaffContactOtp['purpose']) {
    const binding = await this.contactBinding(flow, purpose);
    return this.otp.sendStaffContactOtp(binding, (address, code) =>
      this.email.verifyEmail(address, code),
    );
  }

  async verify(
    flow: BoundStaffFlow,
    purpose: StaffContactOtp['purpose'],
    code: string,
    request: AuditRequest,
  ) {
    const binding = await this.contactBinding(flow, purpose);
    const proof = await this.otp.verifyStaffContactOtp(binding, code);
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const { row, now } = await lockOpenStaffOnboarding(
        manager,
        flow.state,
        true,
      );
      const current = purpose === 'EMAIL' ? row.targetEmail : row.targetPhone;
      const field = purpose === 'EMAIL' ? 'emailVerifiedAt' : 'phoneVerifiedAt';
      if (
        binding.contact !== current ||
        now.getTime() >= proof.expiresAt ||
        (purpose === 'PHONE' && !row.emailVerifiedAt)
      )
        throw new UnauthorizedException('Staff contact proof is unavailable');
      if (row[field]) return;
      await manager.update(StaffOnboardingEntity, row.id, {
        [field]: now,
        updatedAt: now,
      });
      await this.audit.append(manager, {
        ...staffCeremonyAudit(binding.loginAttemptId, request),
        action: 'STAFF_IDENTITY_PROOF_CONFIRMED',
        entityType: 'staff_onboarding',
        entityId: row.id,
        afterValue: { kind: purpose, outcome: 'CONFIRMED' },
      });
    });
  }

  private contactBinding(
    flow: BoundStaffFlow,
    purpose: StaffContactOtp['purpose'],
  ) {
    return staffTransaction(
      this.db,
      async (manager): Promise<StaffContactOtp> => {
        await lockAdminEligibility(manager);
        const { row } = await lockOpenStaffOnboarding(
          manager,
          flow.state,
          true,
        );
        const contact = purpose === 'EMAIL' ? row.targetEmail : row.targetPhone;
        const alreadyVerified =
          purpose === 'EMAIL' ? row.emailVerifiedAt : row.phoneVerifiedAt;
        if (
          !contact ||
          alreadyVerified ||
          !flow.state.proven ||
          (purpose === 'PHONE' && !row.emailVerifiedAt)
        )
          throw new UnauthorizedException('Staff contact proof is unavailable');
        return {
          purpose,
          contact,
          onboardingId: row.id,
          generation: row.generation,
          browserId: flow.state.id,
          subject: flow.state.proven.subject,
          loginAttemptId: flow.state.proven.attemptId,
          expiresAt: Math.min(
            row.expiresAt.getTime(),
            flow.state.expiresAt,
            flow.state.proven.startedAt + staffLoginLifetimeMs,
          ),
        };
      },
    );
  }
}
