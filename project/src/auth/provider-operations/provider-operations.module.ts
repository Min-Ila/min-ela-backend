import {
  ConflictException,
  Inject,
  Injectable,
  Module,
  Optional,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Environment } from '../../config/env.validation.js';
import { CustomerAuth0Lifecycle } from '../../auth0/customer-auth0-lifecycle.js';
import { DataSource, type EntityManager } from 'typeorm';
import { z } from 'zod';
import { AuditCorrelation } from '../../audit/audit-event.js';
import { WorkflowActorType } from '../../audit/audit-log.entity.js';
import { AuditModule } from '../../audit/audit.module.js';
import { AuditService } from '../../audit/audit.service.js';
import type { StaffAuth0Management } from '../../auth0/staff-auth0-management.js';
import {
  STAFF_AUTH0_MANAGEMENT,
  StaffAuth0Module,
} from '../../auth0/staff-auth0.module.js';
import { EmailModule, StaffEmail } from '../../email/email.module.js';
import { InvitationCredentials } from '../../staff-onboarding/invitation-credentials.js';
import { StaffOnboardingEntity } from '../../staff-onboarding/staff-onboarding.entity.js';
import { StaffProfileEntity } from '../../staff-records/staff-profile.entity.js';
import { WarehouseEntity } from '../../inventory/entities/warehouse.entity.js';
import { UserEntity } from '../../users/user.entity.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { RoleEntity } from '../../roles/role.entity.js';
import { AuthAccountSecurityEntity } from '../staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from '../staff-security/auth-mfa-factor.entity.js';
import { StaffSessionRecords } from '../staff-security/staff-session-records.service.js';
import { StaffSecurityRecordsModule } from '../staff-security/staff-security-records.module.js';
import { UserStatus } from '../../users/user-status.enum.js';
import { lockAdminEligibility } from '../staff-security/admin-eligibility-lock.js';
import { staffTransaction } from '../staff-security/staff-transaction.js';
import { IdentityProviderOperationEntity as Operation } from './identity-provider-operation.entity.js';

type OnboardingKind =
  'PROVISION_STAFF' | 'SEND_INVITATION' | 'RECONCILE_CANCELLATION';
type AccountKind = 'BLOCK_ACCOUNT' | 'UNBLOCK_STAFF' | 'REVOKE_PROVIDER_GRANTS';
type FinalStatus = 'SUCCEEDED' | 'SUPERSEDED' | 'REVIEW';
type Outcome =
  | 'CONFIRMED'
  | 'STALE_INTENT'
  | 'AMBIGUOUS'
  | 'ATTEMPTS_EXHAUSTED'
  | 'LEASE_EXPIRED'
  | 'UNSAFE_PREDECESSOR';

const binding = z.strictObject({
  subject: z
    .string()
    .min(1)
    .max(255)
    // oxlint-disable-next-line eslint/no-control-regex -- Provider subjects reject whitespace and controls.
    .regex(/^[^\s\x00-\x1f\x7f]+$/),
  clientId: z
    .string()
    .min(1)
    .max(255)
    // oxlint-disable-next-line eslint/no-control-regex -- Provider client IDs reject whitespace and controls.
    .regex(/^[^\s\x00-\x1f\x7f]+$/),
  connection: z
    .string()
    .min(1)
    .max(255)
    // oxlint-disable-next-line eslint/no-control-regex -- Provider connections reject whitespace and controls.
    .regex(/^[^\s\x00-\x1f\x7f]+$/),
});
type Binding = z.infer<typeof binding>;
type ProviderResult =
  | { kind: 'confirmed'; binding?: Binding }
  | { kind: 'retry-without-effect' }
  | { kind: 'ambiguous' };

type Dispatch =
  | {
      operationId: string;
      kind: OnboardingKind;
      onboardingId: string;
      generation: string;
      email: string | null;
      binding: Binding | null;
      verifier: { version: number; digest: Buffer } | null;
    }
  | {
      operationId: string;
      kind: AccountKind;
      subject: string;
      customer: boolean;
    };

export interface StaffProviderPort {
  execute(input: Dispatch): Promise<ProviderResult>;
  // Authorizes the exact pair for Staff onboarding based on deployment policy.
  acceptsStaffBinding(binding: Binding): boolean;
}

export const STAFF_PROVIDER_PORT = Symbol('STAFF_PROVIDER_PORT');
export const STAFF_PROVIDER_DISPATCH = Symbol('STAFF_PROVIDER_DISPATCH');
export const CUSTOMER_LIFECYCLE_CREDENTIALS = Symbol(
  'CUSTOMER_LIFECYCLE_CREDENTIALS',
);
export const CUSTOMER_LIFECYCLE_PROVIDER = Symbol(
  'CUSTOMER_LIFECYCLE_PROVIDER',
);
export interface CustomerLifecycleProvider {
  blockExactCustomer(subject: string): Promise<void>;
  revokeExactCustomerGrants(subject: string): Promise<void>;
}
const maxAttempts = 5;
const assignmentChanged = Symbol('assignmentChanged');

@Injectable()
export class ProviderIntents {
  async enqueueOnboarding(
    manager: EntityManager,
    row: StaffOnboardingEntity,
    kind: OnboardingKind,
    notBefore?: Date,
  ) {
    await this.enqueue(
      manager,
      {
        onboardingId: row.id,
        generation: row.generation,
        kind,
      },
      notBefore,
    );
  }

  // Call under the Admin advisory lock where applicable and under the target user lock.
  async enqueueDirection(
    manager: EntityManager,
    user: UserEntity,
    direction: 'BLOCK_ACCOUNT' | 'UNBLOCK_STAFF',
    providerCorrelation?: string,
  ) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Durable provider intent requires an active transaction');
    const prior = await manager.findOne(Operation, {
      where: [
        { userId: user.id, kind: 'BLOCK_ACCOUNT' },
        { userId: user.id, kind: 'UNBLOCK_STAFF' },
      ],
      order: { generation: 'DESC' },
    });
    if (
      prior?.kind === direction &&
      (direction === 'BLOCK_ACCOUNT' ||
        (prior.providerCorrelation === providerCorrelation &&
          ['PENDING', 'RUNNING'].includes(prior.status)))
    )
      return prior.generation;
    const generation = String(BigInt(prior?.generation ?? '0') + 1n);
    await this.enqueue(manager, {
      userId: user.id,
      generation,
      kind: direction,
      providerCorrelation,
    });
    if (direction === 'BLOCK_ACCOUNT')
      await this.enqueue(manager, {
        userId: user.id,
        generation,
        kind: 'REVOKE_PROVIDER_GRANTS',
      });
    return generation;
  }

  async enqueueReactivation(
    manager: EntityManager,
    user: UserEntity,
    securityGeneration: string,
    recoveryMarker?: string,
  ) {
    const rows = await manager.find(Operation, {
      where: { userId: user.id },
      order: { generation: 'DESC' },
    });
    const prior = rows.find(
      (row) => row.kind === 'BLOCK_ACCOUNT' || row.kind === 'UNBLOCK_STAFF',
    );
    const fence = recoveryMarker
      ? `recovery:${securityGeneration}:${recoveryMarker}`
      : `staff-security:${securityGeneration}`;
    if (
      prior?.kind === 'UNBLOCK_STAFF' &&
      prior.providerCorrelation === fence &&
      ['PENDING', 'RUNNING'].includes(prior.status)
    )
      return { operationId: prior.id, queued: false };
    const lastBlock = rows.find((row) => row.kind === 'BLOCK_ACCOUNT');
    if (
      !lastBlock ||
      lastBlock.status !== 'SUCCEEDED' ||
      !rows.some(
        (row) =>
          row.generation === lastBlock.generation &&
          row.kind === 'REVOKE_PROVIDER_GRANTS' &&
          row.status === 'SUCCEEDED',
      ) ||
      rows.some(
        (row) =>
          ['PENDING', 'RUNNING'].includes(row.status) ||
          (row.status === 'REVIEW' &&
            !['ATTEMPTS_EXHAUSTED', 'UNSAFE_PREDECESSOR'].includes(
              row.outcomeCode ?? '',
            )),
      )
    )
      throw new ConflictException('Prior provider effects must be resolved');
    const generation = await this.enqueueDirection(
      manager,
      user,
      'UNBLOCK_STAFF',
      fence,
    );
    const operation = await manager.findOneByOrFail(Operation, {
      userId: user.id,
      kind: 'UNBLOCK_STAFF',
      generation,
    });
    return { operationId: operation.id, queued: true };
  }

  private async enqueue(
    manager: EntityManager,
    target:
      | { onboardingId: string; generation: string; kind: OnboardingKind }
      | {
          userId: string;
          generation: string;
          kind: AccountKind;
          providerCorrelation?: string;
        },
    notBefore?: Date,
  ) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Durable provider intent requires an active transaction');
    await manager
      .createQueryBuilder()
      .insert()
      .into(Operation)
      .values({
        ...target,
        nextAttemptAt: notBefore ?? (() => 'clock_timestamp()'),
      })
      .orIgnore()
      .execute();
  }
}

function batchSize(limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new RangeError('Invalid provider work batch size');
}

@Injectable()
export class ProviderOperationWorker {
  constructor(
    private readonly db: DataSource,
    private readonly audit: AuditService,
    @Optional()
    @Inject(STAFF_PROVIDER_PORT)
    private readonly port?: StaffProviderPort,
    @Optional()
    @Inject(STAFF_PROVIDER_DISPATCH)
    private readonly dispatchEnabled = false,
    @Optional()
    private readonly sessions: StaffSessionRecords = new StaffSessionRecords(),
    @Optional()
    private readonly intents: ProviderIntents = new ProviderIntents(),
  ) {}

  // No scheduler or production port is registered in this release.
  async runBatch(limit = 1): Promise<number> {
    batchSize(limit);
    const port = this.port;
    if (!port || !this.dispatchEnabled) return 0;
    const expired: { id: string }[] = await this.db.query(
      `SELECT id FROM identity_provider_operations WHERE status = 'RUNNING'
       AND lease_expires_at <= clock_timestamp() ORDER BY lease_expires_at,id LIMIT $1`,
      [limit],
    );
    for (const { id } of expired)
      await this.withTarget(id, async (manager, operation, _target, now) => {
        if (
          operation.status === 'RUNNING' &&
          operation.leaseExpiresAt &&
          operation.leaseExpiresAt <= now
        )
          await this.finish(manager, operation, 'REVIEW', 'LEASE_EXPIRED');
      });
    const claimed = await staffTransaction(this.db, async (manager) => {
      const rows: { id: string; lease_token: string }[] = await manager.query(
        `WITH due AS (
           SELECT p.id FROM identity_provider_operations p
           WHERE p.status = 'PENDING' AND p.next_attempt_at <= clock_timestamp()
             AND NOT EXISTS (
               SELECT 1 FROM identity_provider_operations other
               WHERE ((p.onboarding_id IS NOT NULL AND p.onboarding_id = other.onboarding_id)
                   OR (p.user_id IS NOT NULL AND p.user_id = other.user_id))
                 AND (other.status = 'RUNNING' OR
                      (other.status = 'PENDING' AND
                        (CASE WHEN other.kind = 'RECONCILE_CANCELLATION' THEN 0 ELSE 1 END,
                         other.generation,
                         CASE WHEN other.kind IN ('SEND_INVITATION', 'REVOKE_PROVIDER_GRANTS') THEN 1 ELSE 0 END,
                         other.next_attempt_at, other.id)
                        < (CASE WHEN p.kind = 'RECONCILE_CANCELLATION' THEN 0 ELSE 1 END,
                           p.generation,
                           CASE WHEN p.kind IN ('SEND_INVITATION', 'REVOKE_PROVIDER_GRANTS') THEN 1 ELSE 0 END,
                           p.next_attempt_at, p.id)))
             )
           ORDER BY p.next_attempt_at,p.id LIMIT $1 FOR UPDATE OF p SKIP LOCKED
         ), claimed AS (
           UPDATE identity_provider_operations p SET status = 'RUNNING', next_attempt_at = NULL,
             attempt_count = attempt_count + 1, lease_token = gen_random_uuid(),
             lease_expires_at = clock_timestamp() + interval '2 minutes'
           FROM due WHERE p.id = due.id RETURNING p.id,p.lease_token
         ) SELECT id,lease_token FROM claimed`,
        [limit],
      );
      return rows;
    });

    await Promise.all(
      claimed.map(async ({ id, lease_token: lease }) => {
        const input = await this.withTarget(
          id,
          async (manager, operation, target, now) => {
            if (!this.ownsLease(operation, lease, now)) return;
            const reason = await this.dispatchBlocker(
              manager,
              operation,
              target,
              now,
            );
            if (reason) {
              await this.finish(
                manager,
                operation,
                reason === 'STALE_INTENT' ? 'SUPERSEDED' : 'REVIEW',
                reason,
              );
              return;
            }
            if (target instanceof StaffOnboardingEntity) {
              const verifiedBinding = binding.safeParse({
                subject: target.providerSubject,
                clientId: target.providerClientId,
                connection: target.providerConnection,
              });
              return {
                operationId: id,
                kind: operation.kind as OnboardingKind,
                onboardingId: target.id,
                generation: target.generation,
                email: target.targetEmail,
                binding: verifiedBinding.success ? verifiedBinding.data : null,
                verifier:
                  operation.kind === 'SEND_INVITATION' &&
                  target.verifierDigest &&
                  target.verifierKeyVersion
                    ? {
                        digest: target.verifierDigest,
                        version: target.verifierKeyVersion,
                      }
                    : null,
              } satisfies Dispatch;
            }
            return {
              operationId: id,
              kind: operation.kind as AccountKind,
              subject: target.auth0Id,
              customer:
                (
                  await manager.findOneByOrFail(RoleEntity, {
                    id: target.roleId,
                  })
                ).code === RoleCode.CUSTOMER,
            } satisfies Dispatch;
          },
        );
        if (!input) return;

        let result: ProviderResult;
        try {
          result = await port.execute(input);
        } catch {
          result = { kind: 'ambiguous' };
        }

        await this.withTarget(id, async (manager, operation, target, now) => {
          if (!this.ownsLease(operation, lease, now)) return;
          if (await this.dispatchBlocker(manager, operation, target, now)) {
            if (
              operation.kind === 'UNBLOCK_STAFF' &&
              target instanceof UserEntity &&
              target.status !== UserStatus.ACTIVE
            )
              await this.intents.enqueueDirection(
                manager,
                target,
                'BLOCK_ACCOUNT',
              );
            await this.finish(manager, operation, 'REVIEW', 'AMBIGUOUS');
            return;
          }
          if (result.kind === 'confirmed') {
            if (
              operation.kind === 'PROVISION_STAFF' &&
              target instanceof StaffOnboardingEntity
            ) {
              const parsed = binding.safeParse(result.binding);
              if (
                !parsed.success ||
                !port.acceptsStaffBinding(parsed.data) ||
                target.providerSubject !== null
              ) {
                await this.finish(manager, operation, 'REVIEW', 'AMBIGUOUS');
                return;
              }
              await manager.update(StaffOnboardingEntity, target.id, {
                providerSubject: parsed.data.subject,
                providerClientId: parsed.data.clientId,
                providerConnection: parsed.data.connection,
                updatedAt: () => 'clock_timestamp()',
              });
            }
            if (
              operation.kind === 'UNBLOCK_STAFF' &&
              target instanceof UserEntity
            )
              await this.completeReactivation(manager, operation, target);
            await this.finish(manager, operation, 'SUCCEEDED', 'CONFIRMED');
          } else if (
            result.kind === 'retry-without-effect' &&
            operation.attemptCount < maxAttempts
          ) {
            await manager.update(Operation, id, {
              status: 'PENDING',
              nextAttemptAt: () =>
                "clock_timestamp() + interval '1 minute' * attempt_count",
              leaseToken: null,
              leaseExpiresAt: null,
            });
          } else {
            await this.finish(
              manager,
              operation,
              'REVIEW',
              result.kind === 'retry-without-effect'
                ? 'ATTEMPTS_EXHAUSTED'
                : 'AMBIGUOUS',
            );
          }
        });
      }),
    );
    return claimed.length;
  }

  private ownsLease(operation: Operation, lease: string, now: Date) {
    return (
      operation.status === 'RUNNING' &&
      operation.leaseToken === lease &&
      operation.leaseExpiresAt !== null &&
      operation.leaseExpiresAt > now
    );
  }

  private async withTarget<T>(
    id: string,
    apply: (
      manager: EntityManager,
      operation: Operation,
      target: StaffOnboardingEntity | UserEntity,
      now: Date,
    ) => Promise<T>,
  ) {
    const observed = await this.db.manager.findOneBy(Operation, { id });
    if (!observed) return;
    for (let retry = 0; retry < 3; retry++) {
      try {
        return await staffTransaction(this.db, async (manager) => {
          await lockAdminEligibility(manager);
          const unblockUserId =
            observed.kind === 'UNBLOCK_STAFF' ? observed.userId : null;
          const proposed = unblockUserId
            ? await manager.findOneBy(StaffProfileEntity, {
                userId: unblockUserId,
              })
            : null;
          if (proposed?.warehouseId) {
            await manager.findOneOrFail(WarehouseEntity, {
              where: { id: proposed.warehouseId },
              lock: { mode: 'pessimistic_read' },
            });
          }
          const target =
            observed.onboardingId !== null
              ? await manager.findOne(StaffOnboardingEntity, {
                  where: { id: observed.onboardingId },
                  lock: { mode: 'pessimistic_write' },
                })
              : await manager.findOne(UserEntity, {
                  where: { id: observed.userId! },
                  lock: { mode: 'pessimistic_write' },
                });
          if (!target) return;
          if (unblockUserId) {
            const current = await manager.findOne(StaffProfileEntity, {
              where: { userId: unblockUserId },
              lock: { mode: 'pessimistic_read' },
            });
            if (current?.warehouseId !== proposed?.warehouseId)
              throw assignmentChanged;
            const security = await manager.findOne(AuthAccountSecurityEntity, {
              where: { userId: unblockUserId },
              lock: { mode: 'pessimistic_write' },
            });
            if (security) {
              await manager.findOne(AuthMfaFactorEntity, {
                where: {
                  userId: unblockUserId,
                  factorGeneration: security.factorGeneration,
                },
                lock: { mode: 'pessimistic_read' },
              });
              await manager.query(
                'SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY id FOR UPDATE',
                [unblockUserId],
              );
            }
          }
          const operation = await manager.findOne(Operation, {
            where: { id },
            lock: { mode: 'pessimistic_write' },
          });
          if (
            !operation ||
            operation.onboardingId !== observed.onboardingId ||
            operation.userId !== observed.userId
          )
            return;
          const [sample]: { now: Date }[] = await manager.query(
            'SELECT clock_timestamp() AS now',
          );
          return apply(manager, operation, target, sample.now);
        });
      } catch (error) {
        if (error !== assignmentChanged) throw error;
      }
    }
  }

  private async dispatchBlocker(
    manager: EntityManager,
    operation: Operation,
    target: StaffOnboardingEntity | UserEntity,
    now: Date,
  ): Promise<'STALE_INTENT' | 'UNSAFE_PREDECESSOR' | undefined> {
    const history = await manager.find(Operation, {
      where:
        target instanceof StaffOnboardingEntity
          ? { onboardingId: target.id }
          : { userId: target.id },
      order: { generation: 'DESC' },
    });
    if (target instanceof StaffOnboardingEntity) {
      const expectedState =
        operation.kind === 'RECONCILE_CANCELLATION' ? 'REVOKED' : 'OPEN';
      if (
        operation.generation !== target.generation ||
        target.state !== expectedState
      )
        return 'STALE_INTENT';
      if (expectedState === 'OPEN' && target.expiresAt <= now)
        return 'STALE_INTENT';
      if (
        operation.kind === 'PROVISION_STAFF' &&
        target.providerSubject !== null
      )
        return 'UNSAFE_PREDECESSOR';
      if (
        operation.kind === 'SEND_INVITATION' &&
        (!target.providerSubject ||
          !history.some(
            (prior) =>
              prior.generation === operation.generation &&
              prior.kind === 'PROVISION_STAFF' &&
              prior.status === 'SUCCEEDED',
          ))
      )
        return 'UNSAFE_PREDECESSOR';
    } else {
      const desired = history.find(
        (row) => row.kind === 'BLOCK_ACCOUNT' || row.kind === 'UNBLOCK_STAFF',
      );
      if (
        !desired ||
        (operation.kind === 'REVOKE_PROVIDER_GRANTS'
          ? desired.kind !== 'BLOCK_ACCOUNT' ||
            desired.generation !== operation.generation
          : desired.id !== operation.id)
      )
        return 'STALE_INTENT';
      if (
        operation.kind === 'UNBLOCK_STAFF' &&
        target.status !== UserStatus.SUSPENDED
      )
        return 'STALE_INTENT';
      if (
        operation.kind !== 'UNBLOCK_STAFF' &&
        target.status === UserStatus.ACTIVE &&
        !(await manager.existsBy(AuthAccountSecurityEntity, {
          userId: target.id,
          providerState: 'BLOCKED',
        }))
      )
        return 'STALE_INTENT';
      if (operation.kind === 'UNBLOCK_STAFF') {
        const [check]: { eligible: boolean }[] = await manager.query(
          `SELECT EXISTS (
             SELECT 1 FROM staff_profiles p
             JOIN auth_account_security s ON s.user_id = p.user_id
             LEFT JOIN auth_mfa_factors f ON f.user_id = s.user_id AND f.factor_generation = s.factor_generation
             JOIN roles r ON r.id = $2
             LEFT JOIN warehouses w ON w.id = p.warehouse_id
             WHERE p.user_id = $1 AND r.code <> 'CUSTOMER'
               AND ((p.warehouse_id IS NULL AND r.code = 'ADMIN') OR w.is_staff_assignment_eligible IS TRUE)
               AND s.email_verified_at IS NOT NULL AND s.phone_verified_at IS NOT NULL
               AND (
                 (s.recovery_marker_id IS NULL AND 'staff-security:' || s.security_generation::text = $3
                   AND f.status = 'ACTIVE' AND f.enrolled_at IS NOT NULL AND f.secret_envelope IS NOT NULL
                   AND f.key_version IS NOT NULL AND f.last_accepted_step IS NOT NULL)
                 OR (r.code = 'ADMIN' AND s.recovery_expires_at > $4
                   AND 'recovery:' || s.security_generation::text || ':' || s.recovery_marker_id::text = $3)
               )
           ) AS eligible`,
          [target.id, target.roleId, operation.providerCorrelation, now],
        );
        if (!check.eligible) return 'UNSAFE_PREDECESSOR';
      }
      if (
        operation.kind === 'UNBLOCK_STAFF' &&
        history.some(
          (prior) =>
            prior.kind === 'REVOKE_PROVIDER_GRANTS' &&
            !['SUCCEEDED', 'SUPERSEDED'].includes(prior.status),
        )
      )
        return 'UNSAFE_PREDECESSOR';
    }
    if (
      (target instanceof StaffOnboardingEntity ||
        operation.kind === 'UNBLOCK_STAFF') &&
      history.some(
        (prior) =>
          prior.id !== operation.id &&
          prior.status === 'REVIEW' &&
          !['ATTEMPTS_EXHAUSTED', 'UNSAFE_PREDECESSOR'].includes(
            prior.outcomeCode ?? '',
          ),
      )
    )
      return 'UNSAFE_PREDECESSOR';
  }

  private async completeReactivation(
    manager: EntityManager,
    operation: Operation,
    target: UserEntity,
  ) {
    const recovery =
      operation.providerCorrelation?.startsWith('recovery:') === true;
    const revokedCount = await this.sessions.revoke(
      manager,
      target.id,
      'ACCOUNT_CHANGED',
    );
    await manager.update(AuthAccountSecurityEntity, target.id, {
      providerState: 'ELIGIBLE',
      providerCheckedAt: () => 'clock_timestamp()',
      ...(!recovery && { securityGeneration: () => 'security_generation + 1' }),
      updatedAt: () =>
        "greatest(clock_timestamp(), updated_at + interval '1 microsecond')",
    });
    if (recovery) return;
    await manager.update(UserEntity, target.id, { status: UserStatus.ACTIVE });
    await this.audit.append(manager, {
      principal: {
        type: WorkflowActorType.WORKER,
        actorRef: 'identity-provider-worker',
      },
      operation: AuditCorrelation.fromOperation(operation.id),
      eventVersion: 1,
      eventCategory: 'SECURITY',
      entityType: 'user',
      entityId: target.id,
      action: 'STAFF_REACTIVATED',
      beforeValue: { status: UserStatus.SUSPENDED },
      afterValue: {
        status: UserStatus.ACTIVE,
        revokedCount,
        workState: 'CONFIRMED',
      },
    });
  }

  private async finish(
    manager: EntityManager,
    operation: Operation,
    status: FinalStatus,
    outcome: Outcome,
  ) {
    await manager.update(Operation, operation.id, {
      status,
      outcomeCode: outcome,
      leaseToken: null,
      leaseExpiresAt: null,
      nextAttemptAt: null,
      finishedAt: () => 'clock_timestamp()',
    });
    await this.audit.append(manager, {
      principal: {
        type: WorkflowActorType.WORKER,
        actorRef: 'identity-provider-worker',
      },
      operation: AuditCorrelation.fromOperation(operation.id),
      eventVersion: 1,
      eventCategory: 'SECURITY',
      action: 'PROVIDER_OPERATION_OUTCOME',
      entityType: operation.onboardingId ? 'staff_onboarding' : 'user',
      entityId: operation.onboardingId ?? operation.userId!,
      afterValue: { status, outcome },
    });
  }
}

@Injectable()
class StaffProviderDispatch implements StaffProviderPort {
  private readonly auth0?: StaffAuth0Management;

  constructor(
    private readonly email: StaffEmail,
    private readonly credentials: InvitationCredentials,
    @Inject(STAFF_AUTH0_MANAGEMENT)
    management: { client: StaffAuth0Management } | null,
    @Optional()
    @Inject(CUSTOMER_LIFECYCLE_PROVIDER)
    private readonly customers?: CustomerLifecycleProvider,
  ) {
    this.auth0 = management?.client;
  }

  acceptsStaffBinding(binding: Binding) {
    return this.auth0?.acceptsStaffBinding(binding) === true;
  }

  async execute(input: Dispatch): Promise<ProviderResult> {
    if ('customer' in input && input.customer) {
      if (!this.customers || input.kind === 'UNBLOCK_STAFF')
        return { kind: 'retry-without-effect' };
      if (input.kind === 'BLOCK_ACCOUNT')
        await this.customers.blockExactCustomer(input.subject);
      else await this.customers.revokeExactCustomerGrants(input.subject);
      return { kind: 'confirmed' };
    }
    if (!this.auth0) return { kind: 'retry-without-effect' };
    if ('onboardingId' in input) {
      switch (input.kind) {
        case 'PROVISION_STAFF':
          if (!input.email) return { kind: 'ambiguous' };
          return {
            kind: 'confirmed',
            binding: await this.auth0.provision(
              input.onboardingId,
              input.email,
            ),
          };
        case 'RECONCILE_CANCELLATION':
          await this.auth0.cancel(input.onboardingId);
          break;
        case 'SEND_INVITATION': {
          if (
            !input.email ||
            !input.verifier ||
            !input.binding ||
            !this.acceptsStaffBinding(input.binding)
          )
            return { kind: 'ambiguous' };
          const token = this.credentials.recover(
            { id: input.onboardingId, generation: input.generation },
            input.verifier.version,
            input.verifier.digest,
          );
          await this.email.invite(input.email, token);
          break;
        }
      }
    } else if (input.kind === 'REVOKE_PROVIDER_GRANTS') {
      await this.auth0.revokeAccountAccess(input.subject);
    } else {
      await this.auth0.setBlocked(
        input.subject,
        input.kind === 'BLOCK_ACCOUNT',
      );
    }
    return { kind: 'confirmed' };
  }
}

@Module({
  imports: [
    ConfigModule,
    AuditModule,
    StaffAuth0Module,
    EmailModule,
    StaffSecurityRecordsModule,
  ],
  providers: [
    InvitationCredentials,
    ProviderIntents,
    ProviderOperationWorker,
    StaffProviderDispatch,
    { provide: STAFF_PROVIDER_PORT, useExisting: StaffProviderDispatch },
    {
      provide: CUSTOMER_LIFECYCLE_PROVIDER,
      inject: [
        ConfigService,
        { token: CUSTOMER_LIFECYCLE_CREDENTIALS, optional: true },
      ],
      useFactory(
        config: ConfigService<Environment, true>,
        credentials?: { clientId: string; clientSecret: string },
      ) {
        if (!credentials) return undefined;
        const allowedClients = config.getOrThrow('AUTH0_CUSTOMER_CLIENT_IDS', {
          infer: true,
        });
        if (
          !credentials.clientId ||
          !credentials.clientSecret ||
          allowedClients.includes(credentials.clientId) ||
          config
            .getOrThrow('AUTH0_STAFF_CLIENT_IDS', { infer: true })
            .includes(credentials.clientId) ||
          config.getOrThrow('AUTH0_MANAGEMENT_CLIENT_ID', { infer: true }) ===
            credentials.clientId
        )
          throw new Error(
            'Invalid Customer lifecycle provider isolation policy',
          );
        return new CustomerAuth0Lifecycle({
          ...credentials,
          domain: config.getOrThrow('AUTH0_DOMAIN', { infer: true }),
          allowedClients,
          allowedConnections: config.getOrThrow('AUTH0_CUSTOMER_CONNECTIONS', {
            infer: true,
          }),
        });
      },
    },
  ],
  exports: [InvitationCredentials, ProviderIntents],
})
export class ProviderOperationsModule {}
