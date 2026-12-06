import {
  ConflictException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { AuditRequest } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import { staffLoginLifetimeMs } from '../auth0/staff-auth0-oidc.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import {
  StaffBrowserFlows,
  type BoundStaffFlow,
} from './staff-browser-flows.js';
import {
  lockOpenStaffOnboarding,
  staffCeremonyAudit,
} from './staff-interactive-auth.js';
import { lockAdminEligibility } from './staff-security/admin-eligibility-lock.js';
import { AuthMfaFactorEntity } from './staff-security/auth-mfa-factor.entity.js';
import { StaffFactorEnvelopes } from './staff-security/staff-factor-envelopes.js';
import { StaffTotp } from './staff-security/staff-totp.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from './staff-security/staff-transaction.js';

function enrollmentBinding(
  factor: Pick<AuthMfaFactorEntity, 'id' | 'factorGeneration'>,
  id: string,
  generation: string,
) {
  return {
    owner: 'onboarding',
    factorId: factor.id,
    factorGeneration: factor.factorGeneration,
    onboardingId: id,
    onboardingGeneration: generation,
  } as const;
}

@Injectable()
export class StaffMfaEnrollment {
  constructor(
    private readonly db: DataSource,
    private readonly flows: StaffBrowserFlows,
    private readonly totp: StaffTotp,
    private readonly envelopes: StaffFactorEnvelopes,
    private readonly audit: AuditService,
  ) {}

  async start(flow: BoundStaffFlow) {
    const { secret, setupUri } = this.totp.setup();
    try {
      const challenge = await staffTransaction(this.db, async (manager) => {
        await lockAdminEligibility(manager);
        const { row } = await lockOpenStaffOnboarding(
          manager,
          flow.state,
          true,
        );
        if (!row.emailVerifiedAt || !row.phoneVerifiedAt || !flow.state.proven)
          throw new UnauthorizedException('Staff enrollment is unavailable');
        const existing = await manager.findOne(AuthMfaFactorEntity, {
          where: { onboardingId: row.id, onboardingGeneration: row.generation },
          lock: { mode: 'pessimistic_write' },
        });
        if (existing && existing.status !== 'PENDING')
          throw new ConflictException('Staff enrollment is unavailable');
        const candidate = {
          id: existing?.id ?? randomUUID(),
          factorGeneration: String(
            BigInt(existing?.factorGeneration ?? '0') + 1n,
          ),
        };
        const now = await staffDatabaseTime(manager);
        const expiresAt = Math.min(
          now.getTime() + 5 * 60_000,
          row.expiresAt.getTime(),
          flow.state.expiresAt,
          flow.state.proven.startedAt + staffLoginLifetimeMs,
        );
        if (now.getTime() >= expiresAt)
          throw new UnauthorizedException('Staff enrollment has expired');
        await manager.save(AuthMfaFactorEntity, {
          ...candidate,
          onboardingId: row.id,
          onboardingGeneration: row.generation,
          status: 'PENDING',
          ...this.envelopes.encrypt(
            enrollmentBinding(candidate, row.id, row.generation),
            secret,
          ),
        });
        return {
          id: randomUUID(),
          expiresAt,
          purpose: 'ENROLLMENT',
          failures: 0,
          factorId: candidate.id,
          factorGeneration: candidate.factorGeneration,
        } as const;
      });
      await this.flows.change(flow, { challenge });
      return {
        challengeId: challenge.id,
        expiresAt: new Date(challenge.expiresAt).toISOString(),
        setupUri,
      };
    } finally {
      secret.fill(0);
    }
  }

  async confirm(
    flow: BoundStaffFlow,
    challengeId: string,
    code: string,
    request: AuditRequest,
  ) {
    const challenge = flow.state.challenge;
    if (
      challenge?.purpose !== 'ENROLLMENT' ||
      challenge.id !== challengeId ||
      !challenge.factorId ||
      !challenge.factorGeneration ||
      challenge.failures >= 5
    )
      throw new UnauthorizedException('Staff enrollment is unavailable');
    const challenged = await this.flows.change(flow, {
      challenge: { ...challenge, failures: challenge.failures + 1 },
    });
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const { row } = await lockOpenStaffOnboarding(manager, flow.state, true);
      const factor = await manager.findOne(AuthMfaFactorEntity, {
        where: {
          id: challenge.factorId,
          factorGeneration: challenge.factorGeneration,
          status: 'PENDING',
          onboardingId: row.id,
          onboardingGeneration: row.generation,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const now = await staffDatabaseTime(manager);
      if (
        !row.emailVerifiedAt ||
        !row.phoneVerifiedAt ||
        !factor?.secretEnvelope ||
        !factor.keyVersion ||
        now.getTime() >= challenge.expiresAt
      )
        throw new UnauthorizedException('Staff enrollment is unavailable');
      const secret = this.envelopes.decrypt(
        enrollmentBinding(factor, row.id, row.generation),
        factor.keyVersion,
        factor.secretEnvelope,
      );
      let step: string | null;
      try {
        step = await this.totp.matchingStep(secret, code, now);
      } finally {
        secret.fill(0);
      }
      if (step === null)
        throw new BusinessException(
          'INVALID_OR_EXPIRED_OTP',
          'Invalid or expired verification code',
          HttpStatus.BAD_REQUEST,
        );
      await manager.update(AuthMfaFactorEntity, factor.id, {
        status: 'VERIFIED',
        lastAcceptedStep: step,
        enrolledAt: now,
      });
      await this.audit.append(manager, {
        ...staffCeremonyAudit(challenge.id, request),
        action: 'STAFF_TOTP_ENROLLMENT_CONFIRMED',
        entityType: 'staff_onboarding',
        entityId: row.id,
        afterValue: { outcome: 'CONFIRMED' },
      });
    });
    return this.flows.change(challenged, { challenge: undefined });
  }
}
