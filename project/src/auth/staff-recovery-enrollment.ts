import {
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { ADMIN_RECOVERY_RELEASE } from '../admin/admin-release.js';
import { lockRecoverableAdmin } from './staff-security/recoverable-admin.js';
import {
  AuditCorrelation,
  userAuditContext,
  type AuditRequest,
} from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import { staffLoginLifetimeMs } from '../auth0/staff-auth0-oidc.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { WarehouseReferences } from '../inventory/warehouse-references.service.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import { StaffProfileEntity } from '../staff-records/staff-profile.entity.js';
import {
  StaffBrowserFlows,
  type BoundStaffFlow,
} from './staff-browser-flows.js';
import {
  STAFF_INTERACTIVE_PROVIDER,
  type StaffInteractiveProvider,
} from './staff-interactive-provider.js';
import { lockAdminEligibility } from './staff-security/admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from './staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from './staff-security/auth-mfa-factor.entity.js';
import { StaffAccountSecurity } from './staff-security/staff-account-security.service.js';
import { StaffFactorEnvelopes } from './staff-security/staff-factor-envelopes.js';
import { StaffTotp } from './staff-security/staff-totp.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from './staff-security/staff-transaction.js';

const unavailable = () =>
  new UnauthorizedException('Staff recovery enrollment is unavailable');
const recoveryRequired = () =>
  new BusinessException(
    'RECOVERY_REQUIRED',
    'Staff recovery approval is required',
    HttpStatus.FORBIDDEN,
  );

@Injectable()
export class StaffRecoveryEnrollment {
  constructor(
    private readonly db: DataSource,
    private readonly flows: StaffBrowserFlows,
    private readonly warehouses: WarehouseReferences,
    private readonly totp: StaffTotp,
    private readonly envelopes: StaffFactorEnvelopes,
    private readonly accountSecurity: StaffAccountSecurity,
    private readonly audit: AuditService,
    @Optional() @Inject(ADMIN_RECOVERY_RELEASE) private readonly release?: true,
    @Optional()
    @Inject(STAFF_INTERACTIVE_PROVIDER)
    private readonly provider?: StaffInteractiveProvider,
  ) {}

  async view(flow: BoundStaffFlow) {
    try {
      return await staffTransaction(this.db, async (manager) => {
        await this.current(manager, flow);
        return 'RECOVERY_ENROLLMENT';
      });
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        (error instanceof BusinessException &&
          error.code === 'RECOVERY_REQUIRED')
      )
        return 'RECOVERY_REQUIRED';
      throw error;
    }
  }

  async start(flow: BoundStaffFlow) {
    await this.checkProvider(flow);
    const { secret, setupUri } = this.totp.setup();
    try {
      const challenge = await staffTransaction(this.db, async (manager) => {
        const { security, now, deadline } = await this.current(manager, flow);
        const id = randomUUID();
        const factorId = randomUUID();
        const sealed = this.envelopes.encrypt(
          {
            owner: 'user',
            userId: security.userId,
            factorId,
            factorGeneration: security.factorGeneration,
          },
          secret,
        );
        return {
          id,
          factorId,
          factorGeneration: security.factorGeneration,
          purpose: 'RECOVERY_ENROLLMENT',
          failures: 0,
          expiresAt: Math.min(now.getTime() + 5 * 60_000, deadline),
          keyVersion: sealed.keyVersion,
          envelope: sealed.secretEnvelope.toString('base64url'),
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
      challenge?.purpose !== 'RECOVERY_ENROLLMENT' ||
      challenge.id !== challengeId ||
      !challenge.factorId ||
      !challenge.factorGeneration ||
      !challenge.keyVersion ||
      !challenge.envelope ||
      challenge.failures >= 5
    )
      throw unavailable();
    const { factorId, factorGeneration, keyVersion } = challenge;
    const secretEnvelope = Buffer.from(challenge.envelope, 'base64url');
    const challenged = await this.flows.change(flow, {
      challenge: { ...challenge, failures: challenge.failures + 1 },
    });
    await this.checkProvider(challenged);
    await staffTransaction(this.db, async (manager) => {
      const { user, security, now } = await this.current(manager, challenged);
      if (
        factorGeneration !== security.factorGeneration ||
        now.getTime() >= challenge.expiresAt
      )
        throw unavailable();
      const secret = this.envelopes.decrypt(
        {
          owner: 'user',
          userId: security.userId,
          factorId,
          factorGeneration,
        },
        keyVersion,
        secretEnvelope,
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
      await manager.insert(AuthMfaFactorEntity, {
        id: factorId,
        userId: security.userId,
        factorGeneration,
        keyVersion,
        secretEnvelope,
        status: 'ACTIVE',
        enrolledAt: now,
        createdAt: now,
        lastAcceptedStep: step,
      });
      await this.accountSecurity.advanceGenerations(manager, security, false);
      await manager.update(AuthAccountSecurityEntity, security.userId, {
        providerCheckedAt: now,
        recoveryMarkerId: null,
        recoveryStartedAt: null,
        recoveryExpiresAt: null,
        updatedAt: () =>
          "greatest(clock_timestamp(), updated_at + interval '1 microsecond')",
      });
      if (user.status === UserStatus.SUSPENDED)
        await manager.update(UserEntity, user.id, {
          status: UserStatus.ACTIVE,
        });
      const marker = security.recoveryMarkerId!;
      await this.audit.append(manager, {
        ...userAuditContext(security.userId, request),
        operation: AuditCorrelation.fromOperation(marker),
        action: 'ADMIN_RECOVERY_REENROLLED',
        eventCategory: 'SECURITY',
        entityType: 'user',
        entityId: security.userId,
        afterValue: { recoveryMarkerId: marker, outcome: 'CONFIRMED' },
      });
    });
    return this.flows.change(challenged, {
      challenge: undefined,
      proven: undefined,
    });
  }

  private async checkProvider(flow: BoundStaffFlow) {
    const proof = flow.state.proven;
    if (
      this.release !== true ||
      !this.provider ||
      !proof?.account?.recoveryMarkerId ||
      proof.clientId !== this.provider.settings.clientId ||
      proof.connection !== this.provider.settings.connection
    )
      throw unavailable();
    await this.provider.management.readEligible(proof);
  }

  private async current(manager: EntityManager, flow: BoundStaffFlow) {
    const proof = flow.state.proven;
    const account = proof?.account;
    if (this.release !== true || !proof || !account?.recoveryMarkerId)
      throw unavailable();
    await lockAdminEligibility(manager);
    const observed = await manager.findOneBy(StaffProfileEntity, {
      userId: account.userId,
    });
    if (observed?.warehouseId)
      await this.warehouses.lockAssignableWarehouse(
        manager,
        observed.warehouseId,
      );
    const { user, profile, security } = await lockRecoverableAdmin(
      manager,
      account.userId,
      true,
    );
    const now = await staffDatabaseTime(manager);
    if (
      user.auth0Id !== proof.subject ||
      profile.warehouseId !== observed?.warehouseId ||
      security.recoveryMarkerId !== account.recoveryMarkerId ||
      security.securityGeneration !== account.securityGeneration ||
      security.factorGeneration !== account.factorGeneration ||
      security.providerState !== 'ELIGIBLE' ||
      !security.recoveryStartedAt ||
      !security.recoveryExpiresAt ||
      proof.startedAt <= security.recoveryStartedAt.getTime() ||
      proof.authenticatedAt * 1000 <= security.recoveryStartedAt.getTime()
    )
      throw unavailable();
    const deadline = Math.min(
      flow.state.expiresAt,
      proof.startedAt + staffLoginLifetimeMs,
      security.recoveryExpiresAt.getTime(),
    );
    if (now.getTime() >= deadline) throw recoveryRequired();
    return { user, security, now, deadline };
  }
}
