import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { DataSource, type EntityManager } from 'typeorm';
import {
  AuditCorrelation,
  userAuditContext,
  type AuditRequest,
} from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import { staffLoginLifetimeMs } from '../auth0/staff-auth0-oidc.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { InternalStaffReceipts } from '../idempotency/internal-staff-receipts.js';
import type { AuthenticationContext } from './auth-request.interface.js';
import {
  assertStaffCsrf,
  assertStaffHost,
  assertStaffOrigin,
  inspectStaffCookies,
  parseStaffCredential,
  setStaffCeremonyHeaders,
  staffCookieOptions,
  staffCsrf,
  staffFlowCookie,
  staffSessionCookie,
} from './staff-browser.js';
import {
  StaffBrowserFlows,
  type BoundStaffFlow,
  type StaffFlowState,
} from './staff-browser-flows.js';
import { assertStaffAttemptFence } from './staff-interactive-auth.js';
import { StaffSessionRevalidator } from './staff-session-revalidator.js';
import { lockAdminEligibility } from './staff-security/admin-eligibility-lock.js';
import { AuthSessionEntity } from './staff-security/auth-session.entity.js';
import { StaffFactorEnvelopes } from './staff-security/staff-factor-envelopes.js';
import { StaffFactorRecords } from './staff-security/staff-security-records.module.js';
import {
  StaffSessionRecords,
  matchesSessionDigest,
  staffSessionDigest,
} from './staff-security/staff-session-records.service.js';
import { StaffTotp } from './staff-security/staff-totp.js';
import {
  staffDatabaseTime,
  staffTransaction,
} from './staff-security/staff-transaction.js';

const eightHours = 8 * 60 * 60_000;
const thirtyMinutes = 30 * 60_000;
type StaffSession = Extract<AuthenticationContext, { kind: 'staff-session' }>;
export const STAFF_SESSION_RELEASE = Symbol('STAFF_SESSION_RELEASE');

@Injectable()
export class StaffSessions {
  constructor(
    private readonly db: DataSource,
    private readonly flows: StaffBrowserFlows,
    private readonly revalidator: StaffSessionRevalidator,
    private readonly records: StaffSessionRecords,
    private readonly factors: StaffFactorRecords,
    private readonly envelopes: StaffFactorEnvelopes,
    private readonly totp: StaffTotp,
    private readonly receipts: InternalStaffReceipts,
    private readonly audit: AuditService,
    @Optional() @Inject(STAFF_SESSION_RELEASE) private readonly released?: true,
  ) {}

  isReleased() {
    return this.released === true;
  }

  assertCurrent(manager: EntityManager, session: StaffSession) {
    return this.revalidator.assertCurrent(manager, session);
  }

  async challenge(flow: BoundStaffFlow) {
    const proven = this.proven(flow.state);
    const now = await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const result = await this.currentAttempt(manager, proven, false);
      return result.now;
    });
    const existing = flow.state.challenge;
    if (existing?.purpose === 'ADMISSION' && existing.expiresAt > now.getTime())
      return {
        challengeId: existing.id,
        expiresAt: new Date(existing.expiresAt).toISOString(),
      };
    const challenge = {
      id: randomUUID(),
      purpose: 'ADMISSION',
      failures: 0,
      expiresAt: Math.min(
        now.getTime() + 120_000,
        flow.state.expiresAt,
        proven.startedAt + staffLoginLifetimeMs,
      ),
    } as const;
    await this.flows.change(flow, { challenge });
    return {
      challengeId: challenge.id,
      expiresAt: new Date(challenge.expiresAt).toISOString(),
    };
  }

  async verify(
    flow: BoundStaffFlow,
    challengeId: string,
    code: string,
    request: AuditRequest,
  ) {
    if (!this.isReleased()) throw new ForbiddenException();
    const proven = this.proven(flow.state);
    const challenge = flow.state.challenge;
    if (
      challenge?.purpose !== 'ADMISSION' ||
      challenge.id !== challengeId ||
      challenge.failures >= 5
    )
      throw new UnauthorizedException('Staff verification is unavailable');
    await this.flows.change(flow, {
      challenge: { ...challenge, failures: challenge.failures + 1 },
    });
    const id = randomUUID();
    const secret = randomBytes(32);
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          'staff-session-admission.v1',
          flow.state.id,
          proven.subject,
          proven.account.securityGeneration,
          proven.account.factorGeneration,
          proven.attemptId,
        ]),
      )
      .digest('hex');
    try {
      const admission = await staffTransaction(this.db, async (manager) => {
        await lockAdminEligibility(manager);
        const { account, security, factor, now } = await this.currentAttempt(
          manager,
          proven,
          true,
        );
        if (
          now.getTime() >=
            Math.min(challenge.expiresAt, flow.state.expiresAt) ||
          !factor.secretEnvelope ||
          !factor.keyVersion
        )
          throw new UnauthorizedException('Staff verification has expired');
        const expiresAt = new Date(now.getTime() + eightHours);
        const intent = {
          kind: 'login',
          attemptId: proven.attemptId,
          userId: account.id,
          fingerprint,
          retainUntil: expiresAt,
        } as const;
        if (await this.receipts.readCommitted(manager, intent))
          throw new BusinessException(
            'LOGIN_ATTEMPT_CONSUMED',
            'Staff sign-in was already completed',
            HttpStatus.CONFLICT,
          );
        const owner = {
          owner: 'user',
          factorId: factor.id,
          factorGeneration: factor.factorGeneration,
          userId: account.id,
        } as const;
        const decoded = this.envelopes.decrypt(
          owner,
          factor.keyVersion,
          factor.secretEnvelope,
        );
        let step: string | null;
        try {
          step = await this.totp.matchingStep(decoded, code, now);
        } finally {
          decoded.fill(0);
        }
        if (step === null)
          throw new BusinessException(
            'INVALID_OR_EXPIRED_OTP',
            'Invalid or expired verification code',
            HttpStatus.BAD_REQUEST,
          );
        if (
          factor.lastAcceptedStep !== null &&
          BigInt(step) <= BigInt(factor.lastAcceptedStep)
        ) {
          await this.audit.append(manager, {
            ...userAuditContext(account.id, request),
            operation: AuditCorrelation.fromOperation(proven.attemptId),
            action: 'STAFF_TOTP_REPLAY_DENIED',
            eventCategory: 'SECURITY',
            entityType: 'user',
            entityId: account.id,
            afterValue: { outcome: 'DENIED' },
          });
          return null;
        }
        if (
          !(await this.factors.advanceAcceptedStep(
            manager,
            { userId: account.id, factorGeneration: factor.factorGeneration },
            factor.id,
            step,
          ))
        )
          throw new UnauthorizedException('Staff verification has changed');
        await this.receipts.consume(manager, intent);
        const session = {
          id,
          userId: account.id,
          securityGeneration: security.securityGeneration,
          factorGeneration: factor.factorGeneration,
          providerClientId: proven.clientId,
          providerConnection: proven.connection,
          admittedAt: now,
          assuredAt: now,
          assuranceExpiresAt: expiresAt,
          expiresAt,
        };
        await this.records.persist(manager, session, secret);
        await this.audit.append(manager, {
          ...userAuditContext(account.id, request),
          operation: AuditCorrelation.fromOperation(proven.attemptId),
          action: 'STAFF_SESSION_ADMITTED',
          eventCategory: 'SECURITY',
          entityType: 'auth_session',
          entityId: id,
          afterValue: { outcome: 'ADMITTED' },
        });
        return { account, session: { ...session, lastActivityAt: now } };
      });
      if (!admission)
        throw new BusinessException(
          'MFA_REPLAY',
          'Verification step was already used',
          HttpStatus.CONFLICT,
        );
      const credential = `${id}.${secret.toString('base64url')}`;
      return {
        credential,
        expiresAt: admission.session.expiresAt,
        view: this.view(admission.session, admission.account, credential),
      };
    } finally {
      secret.fill(0);
    }
  }

  issueCookie(response: Response, credential: string, expires: Date) {
    response.cookie(staffSessionCookie, credential, {
      ...staffCookieOptions,
      expires,
    });
    response.clearCookie(staffFlowCookie, staffCookieOptions);
  }

  async resolve(request: Request, response: Response): Promise<StaffSession> {
    const credential = this.presented(
      request,
      response,
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method),
    );
    const current = await this.current(credential);
    return {
      kind: 'staff-session',
      sessionId: current.session.id,
      account: current.account,
    };
  }

  async inspect(request: Request, response: Response, extend: boolean) {
    const credential = this.presented(request, response, extend);
    const { session, account } = await this.current(credential, extend);
    return this.view(session, account, credential);
  }

  async logout(
    request: Request,
    response: Response,
    auditRequest: AuditRequest,
  ) {
    const credential = this.presented(request, response, true);
    await staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const known = await this.known(manager, credential);
      let current: Awaited<ReturnType<StaffSessionRevalidator['readCurrent']>>;
      try {
        current = await this.revalidator.readCurrent(
          manager,
          known.userId,
          known.id,
          true,
        );
      } catch (error) {
        if (error instanceof ForbiddenException) {
          const latest = await manager.findOneBy(AuthSessionEntity, {
            id: known.id,
          });
          const now = await staffDatabaseTime(manager);
          if (
            latest &&
            (latest.revokedAt || now.getTime() >= this.idleDeadline(latest))
          )
            return;
        }
        throw error;
      }
      const total = await this.records.revoke(
        manager,
        current.account.id,
        'LOGOUT',
        known.id,
      );
      if (total !== 1)
        throw new UnauthorizedException('Authentication required');
      await this.audit.append(manager, {
        ...userAuditContext(known.userId, auditRequest),
        action: 'STAFF_SESSION_REVOKED',
        eventCategory: 'SECURITY',
        entityType: 'auth_session',
        entityId: known.id,
        afterValue: { revocationCount: 1 },
      });
    });
    response.clearCookie(staffSessionCookie, staffCookieOptions);
  }

  assertLogoutRequest(request: Request, response: Response) {
    const parsed = parseStaffCredential(
      this.presented(request, response, true),
    );
    parsed.secret.fill(0);
    return parsed.id;
  }

  private presented(request: Request, response: Response, unsafe: boolean) {
    setStaffCeremonyHeaders(response);
    if (!this.isReleased()) throw new ForbiddenException();
    const { portalOrigin, csrfKey } = this.flows.policy();
    assertStaffHost(request, portalOrigin);
    assertStaffOrigin(request, portalOrigin, unsafe);
    const cookie = inspectStaffCookies(request);
    if (cookie?.name !== staffSessionCookie)
      throw new UnauthorizedException('Authentication required');
    if (unsafe)
      assertStaffCsrf(request, csrfKey, staffSessionCookie, cookie.value);
    return cookie.value;
  }

  private async current(credential: string, extend = false) {
    return staffTransaction(this.db, async (manager) => {
      if (extend) await lockAdminEligibility(manager);
      const known = await this.known(manager, credential);
      let current: Awaited<ReturnType<StaffSessionRevalidator['readCurrent']>>;
      try {
        current = await this.revalidator.readCurrent(
          manager,
          known.userId,
          known.id,
          extend,
        );
      } catch (error) {
        if (error instanceof ForbiddenException) {
          const session = await manager.findOneBy(AuthSessionEntity, {
            id: known.id,
          });
          const now = await staffDatabaseTime(manager);
          if (session?.revokedAt)
            throw new BusinessException(
              'SESSION_REVOKED',
              'Staff session has been revoked',
              HttpStatus.UNAUTHORIZED,
            );
          if (session && now.getTime() >= this.idleDeadline(session))
            throw new BusinessException(
              'SESSION_EXPIRED',
              'Staff session has expired',
              HttpStatus.UNAUTHORIZED,
            );
        }
        throw error;
      }
      if (!extend) return current;
      if (
        !(await this.records.recordActivity(
          manager,
          current.session,
          current.security,
        ))
      )
        throw new UnauthorizedException('Authentication required');
      return {
        ...current,
        session: await manager.findOneByOrFail(AuthSessionEntity, {
          id: known.id,
        }),
      };
    });
  }

  private async known(manager: EntityManager, credential: string) {
    const parsed = parseStaffCredential(credential);
    const session = await manager.findOneBy(AuthSessionEntity, {
      id: parsed.id,
    });
    const hash = staffSessionDigest(parsed.id, parsed.secret);
    parsed.secret.fill(0);
    if (!session || !matchesSessionDigest(hash, session.tokenHash))
      throw new UnauthorizedException('Authentication required');
    return session;
  }

  private view(
    session: Pick<
      AuthSessionEntity,
      'id' | 'userId' | 'expiresAt' | 'assuranceExpiresAt' | 'lastActivityAt'
    >,
    account: StaffSession['account'],
    credential: string,
  ) {
    return {
      sessionId: session.id,
      userId: session.userId,
      role: account.role.code,
      idleExpiresAt: new Date(this.idleDeadline(session)).toISOString(),
      absoluteExpiresAt: session.expiresAt.toISOString(),
      mfaExpiresAt: session.assuranceExpiresAt.toISOString(),
      csrfToken: staffCsrf(
        this.flows.policy().csrfKey,
        staffSessionCookie,
        credential,
      ),
    };
  }

  private idleDeadline(
    session: Pick<
      AuthSessionEntity,
      'lastActivityAt' | 'expiresAt' | 'assuranceExpiresAt'
    >,
  ) {
    return Math.min(
      session.lastActivityAt.getTime() + thirtyMinutes,
      session.expiresAt.getTime(),
      session.assuranceExpiresAt.getTime(),
    );
  }

  private proven(flow: StaffFlowState) {
    const { proven } = flow;
    if (
      !proven?.account ||
      proven.account.recoveryMarkerId ||
      flow.invitation ||
      !this.revalidator.acceptsProvider(proven.clientId, proven.connection)
    )
      throw new UnauthorizedException('Staff verification is unavailable');
    return { ...proven, account: proven.account };
  }

  private async currentAttempt(
    manager: EntityManager,
    proof: ReturnType<StaffSessions['proven']>,
    changeFactor: boolean,
  ) {
    const current = await this.revalidator.readEligibleAccount(
      manager,
      proof.account.userId,
      changeFactor,
    );
    const now = await staffDatabaseTime(manager);
    if (
      current.account.auth0Id !== proof.subject ||
      current.security.securityGeneration !==
        proof.account.securityGeneration ||
      current.security.factorGeneration !== proof.account.factorGeneration ||
      now.getTime() >= proof.startedAt + staffLoginLifetimeMs
    )
      throw new UnauthorizedException('Staff verification has expired');
    await assertStaffAttemptFence(
      manager,
      current.account.id,
      proof.startedAt,
      proof.authenticatedAt,
    );
    return { ...current, now };
  }
}
