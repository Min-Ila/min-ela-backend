import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditCorrelation, type AuditRequest } from '../audit/audit-event.js';
import { WorkflowActorType } from '../audit/audit-log.entity.js';
import { ADMIN_RECOVERY_RELEASE } from '../admin/admin-release.js';
import { lockRecoverableAdmin } from './staff-security/recoverable-admin.js';
import { AuthAccountSecurityEntity } from './staff-security/auth-account-security.entity.js';
import { AuditService } from '../audit/audit.service.js';
import {
  staffLoginLifetimeMs,
  type StaffAuth0Oidc,
} from '../auth0/staff-auth0-oidc.js';
import { StaffProviderBlocked } from '../auth0/staff-auth0-management.js';
import { StaffOnboardingEntity } from '../staff-onboarding/staff-onboarding.entity.js';
import { UserEntity } from '../users/user.entity.js';
import { lockAdminEligibility } from './staff-security/admin-eligibility-lock.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from './staff-security/staff-transaction.js';
import {
  InvalidStaffFlow,
  StaffBrowserFlows,
  type BoundStaffFlow,
  type StaffFlowState,
} from './staff-browser-flows.js';
import {
  STAFF_INTERACTIVE_PROVIDER,
  type StaffInteractiveProvider,
} from './staff-interactive-provider.js';
import { StaffProviderDrift } from './staff-security/staff-provider-drift.js';
import { StaffSessionRevalidator } from './staff-session-revalidator.js';

export function staffCeremonyAudit(id: string, request: AuditRequest) {
  return {
    principal: {
      type: WorkflowActorType.SYSTEM,
      actorRef: 'staff-authentication',
    },
    request,
    operation: AuditCorrelation.fromOperation(id),
    eventVersion: 1,
    eventCategory: 'SECURITY',
  } as const;
}

export async function lockOpenStaffOnboarding(
  manager: EntityManager,
  flow: StaffFlowState,
  requireProof: boolean,
) {
  if (!flow.invitation)
    throw new UnauthorizedException('Staff onboarding is unavailable');
  const row = await manager.findOne(StaffOnboardingEntity, {
    where: {
      id: flow.invitation.id,
      generation: flow.invitation.generation,
      state: 'OPEN',
    },
    lock: { mode: 'pessimistic_write' },
  });
  const now = await staffDatabaseTime(manager);
  if (
    !row?.acceptedAt ||
    row.expiresAt <= now ||
    now.getTime() >= flow.expiresAt
  )
    throw new InvalidStaffFlow('Staff onboarding is unavailable');
  if (
    requireProof &&
    (!flow.proven ||
      flow.proven.account ||
      now.getTime() >= flow.proven.startedAt + staffLoginLifetimeMs ||
      flow.proven.subject !== row.providerSubject ||
      flow.proven.clientId !== row.providerClientId ||
      flow.proven.connection !== row.providerConnection)
  )
    throw new UnauthorizedException('Staff onboarding is unavailable');
  return { row, now };
}

export async function assertStaffAttemptFence(
  manager: EntityManager,
  userId: string,
  startedAt: number,
  authenticatedAt: number,
) {
  // Compare on the database to retain timestamp precision after lock waits.
  const [result]: { current: boolean }[] = await manager.query(
    `SELECT updated_at < to_timestamp($2::double precision / 1000)
          AND updated_at < to_timestamp($3::double precision) AS current
       FROM auth_account_security WHERE user_id = $1`,
    [userId, startedAt, authenticatedAt],
  );
  if (!result?.current)
    throw new UnauthorizedException('Staff sign-in has expired');
}

@Injectable()
export class StaffInteractiveAuth {
  constructor(
    private readonly db: DataSource,
    private readonly flows: StaffBrowserFlows,
    private readonly sessions: StaffSessionRevalidator,
    private readonly audit: AuditService,
    @Optional()
    @Inject(STAFF_INTERACTIVE_PROVIDER)
    private readonly provider?: StaffInteractiveProvider,
    @Optional()
    @Inject(ADMIN_RECOVERY_RELEASE)
    private readonly recoveryRelease?: true,
    @Optional() private readonly drift?: StaffProviderDrift,
  ) {}

  async start(flow: BoundStaffFlow, requested?: 'HOME' | 'ONBOARDING') {
    const provider = this.authority();
    const destination = flow.state.invitation ? 'ONBOARDING' : 'HOME';
    if (requested !== undefined && requested !== destination)
      throw new UnauthorizedException('Staff sign-in is unavailable');
    const { now, expectedSubject } = await staffTransaction(
      this.db,
      async (manager) => {
        await lockAdminEligibility(manager);
        if (destination === 'HOME')
          return {
            now: await staffDatabaseTime(manager),
            expectedSubject: undefined,
          };
        const { row, now } = await lockOpenStaffOnboarding(
          manager,
          flow.state,
          false,
        );
        if (
          !flow.state.passwordReady ||
          !row.providerSubject ||
          row.providerClientId !== provider.settings.clientId ||
          row.providerConnection !== provider.settings.connection
        )
          throw new UnauthorizedException('Staff sign-in is unavailable');
        return { now, expectedSubject: row.providerSubject };
      },
    );
    const attempt = {
      id: randomUUID(),
      startedAt: now.getTime(),
      destination,
      expectedSubject,
      state: randomBytes(32).toString('base64url'),
      nonce: randomBytes(32).toString('base64url'),
      codeVerifier: randomBytes(32).toString('base64url'),
      clientId: provider.settings.clientId,
      connection: provider.settings.connection,
      callbackUri: provider.settings.callbackUri,
    } as const;
    const url = provider.oidc.authorizationUrl(attempt);
    await this.flows.change(flow, {
      login: attempt,
      challenge: undefined,
      proven: undefined,
    });
    return { url };
  }

  async callback(
    flow: BoundStaffFlow,
    state: string,
    outcome: { code: string } | { error: string },
    request: AuditRequest,
  ) {
    const provider = this.authority();
    const attempt = flow.state.login;
    if (
      !attempt ||
      !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      !timingSafeEqual(
        Buffer.from(attempt.state, 'ascii'),
        Buffer.from(state, 'ascii'),
      )
    )
      throw new UnauthorizedException('Staff sign-in is unavailable');
    const consumed = await this.flows.change(flow, { login: undefined });
    const { portalOrigin } = this.flows.policy();
    if ('error' in outcome) {
      await this.denied(
        attempt.id,
        request,
        outcome.error === 'access_denied' ? 'CANCELLED' : 'DENIED',
      );
      if (outcome.error !== 'access_denied')
        throw new UnauthorizedException('Staff sign-in could not be verified');
      return { redirect: new URL('/sign-in/error', portalOrigin).href };
    }
    let proof: Awaited<ReturnType<StaffAuth0Oidc['complete']>> | undefined;
    const providerCheckStartedAt = Date.now();
    try {
      proof = await provider.oidc.complete(attempt, outcome.code);
      await provider.management.readEligible(proof);
    } catch (error) {
      if (
        error instanceof StaffProviderBlocked &&
        proof &&
        attempt.destination === 'HOME' &&
        this.sessions.acceptsProvider(proof.clientId, proof.connection)
      )
        await this.drift?.recordBlocked(
          proof.subject,
          attempt.id,
          providerCheckStartedAt,
          request,
        );
      await this.denied(attempt.id, request, 'DENIED');
      throw new UnauthorizedException('Staff sign-in could not be verified');
    }

    const account = await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      let admitted: NonNullable<StaffFlowState['proven']>['account'];
      if (!this.sessions.acceptsProvider(proof.clientId, proof.connection))
        throw new UnauthorizedException('Staff sign-in could not be verified');
      if (attempt.destination === 'ONBOARDING') {
        const { row, now } = await lockOpenStaffOnboarding(
          manager,
          consumed.state,
          false,
        );
        if (
          row.providerSubject !== proof.subject ||
          row.providerClientId !== proof.clientId ||
          row.providerConnection !== proof.connection ||
          now.getTime() >= attempt.startedAt + staffLoginLifetimeMs
        )
          throw new UnauthorizedException('Staff sign-in has expired');
        await this.audit.append(manager, {
          ...staffCeremonyAudit(attempt.id, request),
          action: 'STAFF_IDENTITY_PROOF_CONFIRMED',
          entityType: 'staff_onboarding',
          entityId: row.id,
          afterValue: { kind: 'PASSWORD', outcome: 'CONFIRMED' },
        });
      } else {
        const target = await manager.findOneBy(UserEntity, {
          auth0Id: proof.subject,
        });
        if (!target)
          throw new UnauthorizedException(
            'Staff sign-in could not be verified',
          );
        const observed =
          this.recoveryRelease === true
            ? await manager.findOneBy(AuthAccountSecurityEntity, {
                userId: target.id,
              })
            : null;
        const recovery = observed?.recoveryMarkerId
          ? await lockRecoverableAdmin(manager, target.id, true)
          : null;
        const current = recovery
          ? { account: recovery.user, security: recovery.security }
          : await this.sessions.readEligibleAccount(manager, target.id);
        const now = await staffDatabaseTime(manager);
        if (recovery && recovery.security.providerState !== 'ELIGIBLE')
          throw new UnauthorizedException('Staff recovery is unavailable');
        await assertStaffAttemptFence(
          manager,
          target.id,
          attempt.startedAt,
          proof.authenticatedAt,
        );
        if (
          current.account.auth0Id !== proof.subject ||
          now.getTime() >=
            Math.min(
              consumed.state.expiresAt,
              attempt.startedAt + staffLoginLifetimeMs,
            )
        )
          throw new UnauthorizedException('Staff sign-in has expired');
        admitted = {
          userId: target.id,
          securityGeneration: current.security.securityGeneration,
          factorGeneration: current.security.factorGeneration,
          ...(recovery?.security.recoveryMarkerId && {
            recoveryMarkerId: recovery.security.recoveryMarkerId,
          }),
        };
      }
      await this.audit.append(manager, {
        ...staffCeremonyAudit(attempt.id, request),
        action: 'STAFF_AUTH_CONTEXT_ESTABLISHED',
        entityType: 'staff_auth_attempt',
        entityId: attempt.id,
        afterValue: { outcome: 'CONFIRMED' },
      });
      return admitted;
    });
    const next = await this.flows.change(
      consumed,
      {
        proven: {
          ...proof,
          attemptId: attempt.id,
          startedAt: attempt.startedAt,
          account,
        },
      },
      true,
    );
    return {
      redirect: new URL(
        attempt.destination === 'ONBOARDING'
          ? '/onboarding'
          : '/sign-in/continue',
        portalOrigin,
      ).href,
      next,
    };
  }

  async password(flow: BoundStaffFlow) {
    const provider = this.authority();
    const { binding, expiresAt } = await staffTransaction(
      this.db,
      async (manager) => {
        await lockAdminEligibility(manager);
        const { row } = await lockOpenStaffOnboarding(
          manager,
          flow.state,
          false,
        );
        if (
          !row.providerSubject ||
          !row.providerClientId ||
          !row.providerConnection ||
          flow.state.proven
        )
          throw new UnauthorizedException(
            'Staff password setup is unavailable',
          );
        return {
          binding: {
            subject: row.providerSubject,
            clientId: row.providerClientId,
            connection: row.providerConnection,
          },
          expiresAt: new Date(
            Math.min(row.expiresAt.getTime(), flow.state.expiresAt),
          ),
        };
      },
    );
    const url = await provider.management.passwordTicket(binding, expiresAt);
    // A superseded generation cannot release its newly minted ticket.
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      await lockOpenStaffOnboarding(manager, flow.state, false);
    });
    await this.flows.change(flow, { passwordReady: true });
    return { url };
  }

  private denied(
    id: string,
    request: AuditRequest,
    outcome: 'DENIED' | 'CANCELLED',
  ) {
    return staffTransaction(this.db, (manager) =>
      this.audit.append(manager, {
        ...staffCeremonyAudit(id, request),
        action: 'STAFF_AUTH_DENIED',
        entityType: 'staff_auth_attempt',
        entityId: id,
        afterValue: { outcome },
      }),
    );
  }

  private authority() {
    if (
      !this.provider ||
      new URL(this.provider.settings.callbackUri).origin !==
        this.flows.policy().portalOrigin
    )
      throw new ServiceUnavailableException(
        'Staff identity provider is unavailable',
      );
    return this.provider;
  }
}
