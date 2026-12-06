import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Inject,
  Optional,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { z } from 'zod';
import {
  staffInvitationReasons,
  userAuditContext,
  type AuditRequest,
} from '../audit/audit-event.js';
import { STAFF_OPERATIONAL_ASSIGNMENTS } from '../admin/admin-release.js';
import { WarehouseReferences } from '../inventory/warehouse-references.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticationContext } from '../auth/auth-request.interface.js';
import { IdentityProviderOperationEntity as Operation } from '../auth/provider-operations/identity-provider-operation.entity.js';
import { ProviderIntents } from '../auth/provider-operations/provider-operations.module.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { AuthMfaFactorEntity } from '../auth/staff-security/auth-mfa-factor.entity.js';
import { StaffFactorRecords } from '../auth/staff-security/staff-security-records.module.js';
import {
  postgresCode,
  staffDatabaseTime,
  staffTransaction,
} from '../auth/staff-security/staff-transaction.js';
import { staffPasswordTicketLimitSeconds } from '../auth0/staff-auth0-management.js';
import { normalizePhoneNumber } from '../common/utils/phone-number.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import {
  GeographyAccessService,
  requireGeographyStaffSession,
} from '../geography/services/geography-access.service.js';
import {
  IdempotencyService,
  STAFF_INVITATION_ISSUE_SCOPE,
  STAFF_INVITATION_REISSUE_SCOPE,
  STAFF_INVITATION_REVOKE_SCOPE,
} from '../idempotency/idempotency.service.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RoleEntity } from '../roles/role.entity.js';
import {
  InvitationCredentials,
  invitationLifetimeMs,
} from './invitation-credentials.js';
import { StaffOnboardingEntity as Invitation } from './staff-onboarding.entity.js';

export const invitationIssueInput = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  phone: z.string().max(40),
  role: z.enum([
    RoleCode.ADMIN,
    RoleCode.INVENTORY,
    RoleCode.OPERATIONS,
    RoleCode.FIELD_TEAM_LEADER,
  ]),
  warehouseId: z.uuid().nullable().optional(),
});
export const invitationReasonInput = z.strictObject({
  reason: z.enum(staffInvitationReasons),
});

type InvitationContext = {
  authentication: AuthenticationContext | undefined;
  request: AuditRequest;
};

type Command =
  | {
      kind: 'issue';
      email: string;
      phone: string;
      role: Exclude<RoleCode, RoleCode.CUSTOMER>;
      warehouseId: string | null;
    }
  | {
      kind: 'reissue' | 'revoke';
      id: string;
      reason: z.output<typeof invitationReasonInput>['reason'];
    };

const scope = {
  issue: STAFF_INVITATION_ISSUE_SCOPE,
  revoke: STAFF_INVITATION_REVOKE_SCOPE,
  reissue: STAFF_INVITATION_REISSUE_SCOPE,
} as const;
const permission = PermissionRegistry.STAFF_CREATE.code;
const scrub = {
  verifierDigest: null,
  verifierKeyVersion: null,
  providerSubject: null,
  providerClientId: null,
  providerConnection: null,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
} as const;

function workState(operation: Operation | undefined) {
  switch (operation?.status) {
    case 'SUCCEEDED':
      return 'CONFIRMED';
    case 'RUNNING':
      return 'RUNNING';
    case 'PENDING':
      return operation.attemptCount > 0 ? 'RETRY_SCHEDULED' : 'QUEUED';
    case 'REVIEW':
      return operation.outcomeCode === 'ATTEMPTS_EXHAUSTED'
        ? 'FAILED'
        : 'REVIEW_REQUIRED';
    default:
      return 'NONE';
  }
}

export function invitationView(
  row: Invitation,
  now: Date,
  operations: Operation[],
  role: Exclude<RoleCode, RoleCode.CUSTOMER> = RoleCode.ADMIN,
) {
  const state =
    row.state === 'REVOKED' || row.state === 'ACTIVATED'
      ? row.state
      : row.expiresAt <= now
        ? 'EXPIRED'
        : row.acceptedAt
          ? 'ACCEPTED'
          : 'OPEN';
  const current = operations.filter(
    ({ generation }) => generation === row.generation,
  );
  const email = row.targetEmail;
  return {
    id: row.id,
    role,
    warehouseId: row.warehouseId,
    emailMasked: email
      ? `${email[0]}***${email.slice(email.lastIndexOf('@'))}`
      : '',
    phoneMasked: row.targetPhone
      ? `+963******${row.targetPhone.slice(-4)}`
      : '',
    expiresAt: row.expiresAt.toISOString(),
    state,
    provisioning: workState(
      current.find(({ kind }) => kind === 'PROVISION_STAFF'),
    ),
    delivery: workState(current.find(({ kind }) => kind === 'SEND_INVITATION')),
    activatedUserId: row.activatedUserId ?? null,
  };
}

type InvitationView = ReturnType<typeof invitationView>;

@Injectable()
export class AdminInvitations {
  constructor(
    private readonly db: DataSource,
    private readonly access: GeographyAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly credentials: InvitationCredentials,
    private readonly jobs: ProviderIntents,
    private readonly factors: StaffFactorRecords,
    private readonly audit: AuditService,
    @Optional() private readonly warehouses?: WarehouseReferences,
    @Optional()
    @Inject(STAFF_OPERATIONAL_ASSIGNMENTS)
    private readonly operationalAssignments = false,
  ) {}

  issue(
    input: z.output<typeof invitationIssueInput>,
    key: string | undefined,
    context: InvitationContext,
  ) {
    if (
      !this.operationalAssignments &&
      (input.role !== RoleCode.ADMIN || input.warehouseId != null)
    )
      throw new BadRequestException('Staff assignment is unavailable');
    return this.mutate(
      {
        kind: 'issue',
        email: input.email,
        phone: normalizePhoneNumber(input.phone),
        role: input.role,
        warehouseId: input.warehouseId?.toLowerCase() ?? null,
      },
      key,
      context,
    );
  }

  reissue(
    id: string,
    input: z.output<typeof invitationReasonInput>,
    key: string | undefined,
    context: InvitationContext,
  ) {
    return this.mutate({ kind: 'reissue', id, ...input }, key, context);
  }

  revoke(
    id: string,
    input: z.output<typeof invitationReasonInput>,
    key: string | undefined,
    context: InvitationContext,
  ) {
    return this.mutate({ kind: 'revoke', id, ...input }, key, context);
  }

  get(id: string, context: InvitationContext) {
    return staffTransaction(this.db, async (manager) => {
      // The advisory lock stabilizes the invitation before authorizing its projection.
      await lockAdminEligibility(manager);
      await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        permission,
      );
      const row = await manager.findOneBy(Invitation, {
        id,
        kind: 'INVITATION',
      });
      if (!row) throw new NotFoundException('Staff invitation is unavailable');
      return this.project(manager, row);
    });
  }

  private async mutate(
    command: Command,
    key: string | undefined,
    context: InvitationContext,
  ) {
    const { account } = requireGeographyStaffSession(context.authentication);
    const canonical =
      command.kind === 'issue'
        ? [
            this.credentials.fingerprint(command.email, command.phone),
            command.role,
            command.warehouseId ?? '',
          ]
        : [command.id, command.reason];
    const intent = this.idempotency.identifyForUser(
      account.id,
      scope[command.kind],
      key,
      canonical,
    );
    try {
      return await staffTransaction(this.db, async (manager) => {
        await lockAdminEligibility(manager);
        const receipt = await this.idempotency.begin(manager, intent);
        const observed =
          command.kind === 'issue' || !this.operationalAssignments
            ? null
            : await manager.findOneBy(Invitation, {
                id: command.id,
                kind: 'INVITATION',
              });
        const warehouseId =
          command.kind === 'issue'
            ? command.warehouseId
            : (observed?.warehouseId ?? null);
        if (warehouseId && command.kind !== 'revoke') {
          if (!this.warehouses)
            throw new ConflictException('Staff assignment is unavailable');
          await this.warehouses.lockAssignmentRows(manager, [warehouseId]);
        }
        const current =
          command.kind === 'issue'
            ? null
            : await manager.findOne(Invitation, {
                where: { id: command.id, kind: 'INVITATION' },
                lock: { mode: 'pessimistic_write' },
              });
        const actor = await this.access.requireCurrentAdmin(
          manager,
          context.authentication,
          permission,
        );
        this.idempotency.assertMatchingRequest(receipt, intent);
        const replay = this.idempotency.response<InvitationView>(receipt);
        if (replay) return replay.body;
        const role = await manager.findOneBy(
          RoleEntity,
          command.kind === 'issue'
            ? { code: command.role }
            : this.operationalAssignments && current
              ? { id: current.intendedRoleId }
              : { code: RoleCode.ADMIN },
        );
        if (!role || role.code === RoleCode.CUSTOMER)
          throw new ConflictException('Staff role is unavailable');
        if (command.kind !== 'revoke') {
          if (warehouseId)
            await this.warehouses!.lockAssignableWarehouse(
              manager,
              warehouseId,
            );
          else if (role.code !== RoleCode.ADMIN)
            throw new BusinessException(
              'WAREHOUSE_INELIGIBLE',
              'An eligible Staff assignment is required',
              HttpStatus.CONFLICT,
            );
        }
        let now = await staffDatabaseTime(manager);
        let row: Invitation;
        if (command.kind === 'issue') {
          await this.assertContactsAvailable(
            manager,
            command.email,
            command.phone,
          );
          const id = randomUUID();
          const generation = '1';
          row = await manager.save(Invitation, {
            id,
            generation,
            kind: 'INVITATION',
            state: 'OPEN',
            issuedByUserId: actor,
            intendedRoleId: role.id,
            warehouseId,
            targetEmail: command.email,
            targetPhone: command.phone,
            issuedAt: now,
            createdAt: now,
            updatedAt: now,
            expiresAt: new Date(now.getTime() + invitationLifetimeMs),
            ...this.credentials.reserve({ id, generation }),
          });
          await this.jobs.enqueueOnboarding(manager, row, 'PROVISION_STAFF');
          await this.jobs.enqueueOnboarding(manager, row, 'SEND_INVITATION');
        } else {
          if (!current)
            throw new NotFoundException('Staff invitation is unavailable');
          if (
            current.state !== 'OPEN' ||
            current.intendedRoleId !== role.id ||
            (command.kind !== 'revoke' &&
              current.warehouseId !== warehouseId) ||
            !current.targetEmail ||
            !current.targetPhone
          )
            throw new ConflictException('Staff invitation cannot be changed');
          const factor = await manager.findOne(AuthMfaFactorEntity, {
            where: {
              onboardingId: current.id,
              onboardingGeneration: current.generation,
            },
            lock: { mode: 'pessimistic_write' },
          });
          now = await staffDatabaseTime(manager);
          if (command.kind === 'revoke') {
            if (current.expiresAt <= now)
              throw new BusinessException(
                'INVITATION_EXPIRED',
                'Staff invitation has expired',
                HttpStatus.CONFLICT,
              );
            row = await manager.save(Invitation, {
              ...current,
              ...scrub,
              state: 'REVOKED',
              revokedAt: now,
              updatedAt: now,
              targetEmail: null,
              targetPhone: null,
            });
            if (factor) await this.factors.revoke(manager, factor.id);
            await this.jobs.enqueueOnboarding(
              manager,
              row,
              'RECONCILE_CANCELLATION',
            );
          } else {
            await this.assertContactsAvailable(
              manager,
              current.targetEmail,
              current.targetPhone,
              current.id,
            );
            if (now <= current.issuedAt)
              throw new ConflictException(
                'Staff invitation cannot yet be reissued',
              );
            const generation = String(BigInt(current.generation) + 1n);
            const currentProvision = await manager.findOneBy(Operation, {
              onboardingId: current.id,
              generation: current.generation,
              kind: 'PROVISION_STAFF',
            });
            const fence = Math.max(
              current.acceptedAt
                ? current.expiresAt.getTime() +
                    staffPasswordTicketLimitSeconds * 1000
                : 0,
              currentProvision?.nextAttemptAt?.getTime() ?? 0,
            );
            const notBefore =
              fence > now.getTime() ? new Date(fence) : undefined;
            row = await manager.save(Invitation, {
              ...current,
              ...scrub,
              generation,
              issuedAt: now,
              updatedAt: now,
              expiresAt: new Date(now.getTime() + invitationLifetimeMs),
              acceptedAt: null,
              ...this.credentials.reserve({ id: current.id, generation }),
            });
            if (factor) await this.factors.revoke(manager, factor.id);
            await this.jobs.enqueueOnboarding(
              manager,
              row,
              'PROVISION_STAFF',
              notBefore,
            );
            await this.jobs.enqueueOnboarding(
              manager,
              row,
              'SEND_INVITATION',
              notBefore,
            );
          }
        }

        const auditContext = {
          ...userAuditContext(actor, context.request),
          eventCategory: 'SECURITY',
          entityType: 'staff_onboarding',
          entityId: row.id,
        } as const;
        const target = { role: role.code, warehouseId: row.warehouseId };
        if (command.kind === 'issue')
          await this.audit.append(manager, {
            ...auditContext,
            action: 'STAFF_INVITATION_ISSUED',
            afterValue: { ...target, state: 'OPEN' },
          });
        else if (command.kind === 'revoke')
          await this.audit.append(manager, {
            ...auditContext,
            action: 'STAFF_INVITATION_REVOKED',
            reasonCode: 'INVITATION_REVOCATION',
            afterValue: { ...target, state: 'REVOKED', reason: command.reason },
          });
        else
          await this.audit.append(manager, {
            ...auditContext,
            action: 'STAFF_INVITATION_REISSUED',
            reasonCode: 'INVITATION_REISSUE',
            afterValue: { ...target, state: 'OPEN', reason: command.reason },
          });
        const view = await this.project(manager, row, role.code);
        await this.idempotency.complete(
          manager,
          receipt.id,
          actor,
          command.kind === 'issue' ? 201 : 200,
          view,
        );
        return view;
      });
    } catch (error) {
      if (postgresCode(error) === '23505')
        throw new ConflictException('Staff invitation is unavailable');
      throw error;
    }
  }

  private async project(
    manager: EntityManager,
    row: Invitation,
    knownRole?: Exclude<RoleCode, RoleCode.CUSTOMER>,
  ) {
    const role =
      knownRole ??
      (this.operationalAssignments
        ? (await manager.findOneBy(RoleEntity, { id: row.intendedRoleId }))
            ?.code
        : RoleCode.ADMIN);
    if (!role || role === RoleCode.CUSTOMER)
      throw new ConflictException('Staff role is unavailable');
    const now = await staffDatabaseTime(manager);
    const operations = await manager.findBy(Operation, {
      onboardingId: row.id,
      generation: row.generation,
    });
    return invitationView(row, now, operations, role);
  }

  private async assertContactsAvailable(
    manager: EntityManager,
    email: string,
    phone: string,
    except?: string,
  ) {
    const [result]: { conflict: boolean }[] = await manager.query(
      `SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = $1 OR phone = $2)
       OR EXISTS (SELECT 1 FROM staff_onboardings WHERE state = 'OPEN'
         AND ($3::uuid IS NULL OR id <> $3) AND (target_email = $1 OR target_phone = $2)) AS conflict`,
      [email, phone, except ?? null],
    );
    if (result.conflict)
      throw new ConflictException('Staff invitation is unavailable');
  }
}
