import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import {
  AuditCorrelation,
  userAuditContext,
  type AuditRequest,
} from '../audit/audit-event.js';
import { WorkflowActorType } from '../audit/audit-log.entity.js';
import { AuditService } from '../audit/audit.service.js';
import type { BoundStaffFlow } from '../auth/staff-browser-flows.js';
import { parseStaffCredential } from '../auth/staff-browser.js';
import { lockOpenStaffOnboarding } from '../auth/staff-interactive-auth.js';
import { StaffSessionRevalidator } from '../auth/staff-session-revalidator.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { AuthAccountSecurityEntity } from '../auth/staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../auth/staff-security/auth-mfa-factor.entity.js';
import { StaffFactorEnvelopes } from '../auth/staff-security/staff-factor-envelopes.js';
import {
  postgresCode,
  staffDatabaseTime,
  staffTransaction,
} from '../auth/staff-security/staff-transaction.js';
import { staffLoginLifetimeMs } from '../auth0/staff-auth0-oidc.js';
import { InternalStaffReceipts } from '../idempotency/internal-staff-receipts.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RoleEntity } from '../roles/role.entity.js';
import { StaffRecords } from '../staff-records/staff-records.module.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import { StaffOnboardingEntity } from './staff-onboarding.entity.js';

import { STAFF_OPERATIONAL_ASSIGNMENTS } from '../admin/admin-release.js';
import { WarehouseReferences } from '../inventory/warehouse-references.service.js';

const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  // oxlint-disable-next-line eslint/no-control-regex -- Activation names reject control characters and surrogates.
  .refine((value) => !/[\u0000-\u001f\u007f\p{Cs}]/u.test(value));
export const activationInput = z.strictObject({
  firstName: name,
  lastName: name,
});

@Injectable()
export class StaffActivation {
  constructor(
    private readonly db: DataSource,
    private readonly staff: StaffRecords,
    private readonly envelopes: StaffFactorEnvelopes,
    private readonly receipts: InternalStaffReceipts,
    private readonly sessions: StaffSessionRevalidator,
    private readonly audit: AuditService,
    @Optional() private readonly warehouses?: WarehouseReferences,
    @Optional()
    @Inject(STAFF_OPERATIONAL_ASSIGNMENTS)
    private readonly operationalAssignments = false,
  ) {}

  async activate(
    flow: BoundStaffFlow,
    input: z.output<typeof activationInput>,
    key: string | undefined,
    request: AuditRequest,
  ) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9._~-]{1,200}$/.test(key))
      throw new BadRequestException(
        'A valid Idempotency-Key header is required',
      );
    const { invitation, proven } = flow.state;
    if (
      !invitation ||
      !proven ||
      proven.account ||
      !this.sessions.acceptsProvider(proven.clientId, proven.connection)
    )
      throw new UnauthorizedException('Staff activation is unavailable');
    const { secret } = parseStaffCredential(flow.credential);
    const fingerprint = createHmac('sha256', secret)
      .update(
        JSON.stringify([
          'staff-activation.v1',
          flow.state.id,
          proven.attemptId,
          key,
          input.firstName,
          input.lastName,
        ]),
      )
      .digest('hex');
    secret.fill(0);
    const receipt = {
      kind: 'activation',
      onboardingId: invitation.id,
      generation: invitation.generation,
      fingerprint,
    } as const;
    try {
      return await staffTransaction(this.db, async (manager) => {
        await lockAdminEligibility(manager);
        const observed = this.operationalAssignments
          ? await manager.findOneBy(StaffOnboardingEntity, {
              id: invitation.id,
              generation: invitation.generation,
            })
          : null;
        if (observed?.warehouseId && observed.state === 'OPEN') {
          if (!this.warehouses)
            throw new UnauthorizedException('Staff activation is unavailable');
          await this.warehouses.lockAssignableWarehouse(
            manager,
            observed.warehouseId,
          );
        }
        const prior = await manager.findOne(StaffOnboardingEntity, {
          where: { id: invitation.id, generation: invitation.generation },
          lock: { mode: 'pessimistic_write' },
        });
        const now = await staffDatabaseTime(manager);
        if (
          !prior ||
          now >= prior.expiresAt ||
          now.getTime() >=
            Math.min(
              flow.state.expiresAt,
              proven.startedAt + staffLoginLifetimeMs,
            )
        )
          throw new UnauthorizedException('Staff activation is unavailable');
        if (prior.state === 'ACTIVATED') {
          const stored = await this.receipts.readCommitted(manager, receipt);
          if (
            stored?.activation &&
            stored.activation.userId === prior.activatedUserId
          )
            return stored.activation;
          throw new ConflictException(
            'Staff activation has already been completed',
          );
        }
        const { row } = await lockOpenStaffOnboarding(
          manager,
          flow.state,
          true,
        );
        if (
          !row.targetEmail ||
          !row.targetPhone ||
          !row.emailVerifiedAt ||
          !row.phoneVerifiedAt ||
          row.warehouseId !== (observed?.warehouseId ?? null) ||
          (row.kind === 'BOOTSTRAP' && row.warehouseId !== null) ||
          !['BOOTSTRAP', 'INVITATION'].includes(row.kind) ||
          (row.kind === 'BOOTSTRAP' && !row.bootstrapOperatorRef)
        )
          throw new UnauthorizedException('Staff activation is unavailable');
        const role = await manager.findOneBy(RoleEntity, {
          id: row.intendedRoleId,
          ...(!this.operationalAssignments || row.kind === 'BOOTSTRAP'
            ? { code: RoleCode.ADMIN }
            : {}),
        });
        if (
          !role ||
          role.code === RoleCode.CUSTOMER ||
          (!row.warehouseId && role.code !== RoleCode.ADMIN)
        )
          throw new UnauthorizedException('Staff activation is unavailable');
        const [check]: { conflict: boolean; has_staff: boolean }[] =
          await manager.query(
            `SELECT EXISTS (SELECT 1 FROM users WHERE auth0_id = $1 OR lower(email) = $2 OR phone = $3) AS conflict,
                  EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code <> 'CUSTOMER') AS has_staff`,
            [proven.subject, row.targetEmail, row.targetPhone],
          );
        if (check.conflict || (row.kind === 'BOOTSTRAP' && check.has_staff))
          throw new ConflictException('Staff activation is unavailable');
        const userId = randomUUID();
        // Reserve the account and its profile/security before acquiring the factor row.
        // A later denial or mandatory audit failure rolls back the entire transaction.
        await manager.insert(UserEntity, {
          id: userId,
          auth0Id: proven.subject,
          roleId: role.id,
          status: UserStatus.ACTIVE,
          firstName: input.firstName,
          lastName: input.lastName,
          email: row.targetEmail,
          phone: row.targetPhone,
        });
        const profile = await this.staff.createProfile(
          manager,
          userId,
          row.warehouseId,
          now,
        );
        const factor = await manager.findOneBy(AuthMfaFactorEntity, {
          onboardingId: row.id,
          onboardingGeneration: row.generation,
          status: 'VERIFIED',
        });
        if (
          !factor?.enrolledAt ||
          factor.lastAcceptedStep === null ||
          !factor.secretEnvelope ||
          !factor.keyVersion
        )
          throw new UnauthorizedException('Staff activation is unavailable');
        await manager.insert(AuthAccountSecurityEntity, {
          userId,
          factorGeneration: factor.factorGeneration,
          securityGeneration: '1',
          emailVerifiedAt: row.emailVerifiedAt,
          phoneVerifiedAt: row.phoneVerifiedAt,
          mfaEnrolledAt: factor.enrolledAt,
          providerCheckedAt: now,
          providerState: 'ELIGIBLE',
          updatedAt: now,
        });
        const candidate = await manager.findOne(AuthMfaFactorEntity, {
          where: {
            id: factor.id,
            onboardingId: row.id,
            onboardingGeneration: row.generation,
            factorGeneration: factor.factorGeneration,
            status: 'VERIFIED',
          },
          lock: { mode: 'pessimistic_write' },
        });
        const activatedAt = await staffDatabaseTime(manager);
        if (
          !candidate?.secretEnvelope ||
          !candidate.keyVersion ||
          candidate.lastAcceptedStep === null ||
          activatedAt >= row.expiresAt ||
          activatedAt.getTime() >=
            Math.min(
              flow.state.expiresAt,
              proven.startedAt + staffLoginLifetimeMs,
            )
        )
          throw new UnauthorizedException('Staff activation is unavailable');
        const envelope = this.envelopes.decrypt(
          {
            owner: 'onboarding',
            factorId: candidate.id,
            factorGeneration: candidate.factorGeneration,
            onboardingId: row.id,
            onboardingGeneration: row.generation,
          },
          candidate.keyVersion,
          candidate.secretEnvelope,
        );
        try {
          const sealed = this.envelopes.encrypt(
            {
              owner: 'user',
              factorId: candidate.id,
              factorGeneration: candidate.factorGeneration,
              userId,
            },
            envelope,
          );
          await manager.update(AuthMfaFactorEntity, candidate.id, {
            ...sealed,
            status: 'ACTIVE',
            userId,
            onboardingId: null,
            onboardingGeneration: null,
          });
        } finally {
          envelope.fill(0);
        }
        await manager.update(StaffOnboardingEntity, row.id, {
          state: 'ACTIVATED',
          activatedUserId: userId,
          activatedAt,
          updatedAt: activatedAt,
          targetEmail: null,
          targetPhone: null,
          verifierDigest: null,
          verifierKeyVersion: null,
          providerSubject: null,
          providerClientId: null,
          providerConnection: null,
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
        });
        const employeeNumber = profile.employeeNo;
        const receiptId = await this.receipts.consume(manager, {
          ...receipt,
          userId,
          employeeNumber,
          retainUntil: new Date(activatedAt.getTime() + 24 * 60 * 60_000),
        });
        const target = {
          role: role.code,
          warehouseId: row.warehouseId,
          outcome: 'ACTIVATED',
        } as const;
        if (row.kind === 'BOOTSTRAP' && row.bootstrapOperatorRef) {
          await this.audit.append(manager, {
            principal: {
              type: WorkflowActorType.BOOTSTRAP,
              actorRef: row.bootstrapOperatorRef,
            },
            request,
            operation: AuditCorrelation.fromOperation(receiptId),
            eventVersion: 1,
            eventCategory: 'SECURITY',
            action: 'BOOTSTRAP_ACTIVATED',
            entityType: 'staff_onboarding',
            entityId: row.id,
            afterValue: {
              role: RoleCode.ADMIN,
              warehouseId: null,
              outcome: 'ACTIVATED',
            },
          });
        }
        await this.audit.append(manager, {
          ...userAuditContext(userId, request),
          operation: AuditCorrelation.fromOperation(receiptId),
          eventCategory: 'SECURITY',
          action: 'STAFF_ACTIVATED',
          entityType: 'user',
          entityId: userId,
          afterValue: target,
        });
        return { userId, employeeNumber };
      });
    } catch (error) {
      if (postgresCode(error) === '23505')
        throw new ConflictException('Staff activation is unavailable');
      throw error;
    }
  }
}
