import { createHmac, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { z } from 'zod';

import { type AuditRequest, userAuditContext } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import type { AccessContext } from '../auth/auth-request.interface.js';
import { eligibleCustomerConnections } from '../auth/customer-application.js';
import type { JwtIdentity } from '../auth/jwt-identity.interface.js';
import {
  RECENT_AUTHENTICATION_SECONDS,
  requireRecentAuthentication,
} from '../auth/recent-authentication.js';
import {
  eligibleProviderIdentity,
  type Auth0User,
} from '../auth0/auth0-user.interface.js';
import { Auth0Service } from '../auth0/auth0.service.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { normalizePhoneNumber } from '../common/utils/phone-number.js';
import type { Environment } from '../config/env.validation.js';
import {
  EMAIL_SYNC_SCOPE,
  IdempotencyService,
  PHONE_CHANGE_SCOPE,
} from '../idempotency/idempotency.service.js';
import {
  OtpService,
  type ContactOtpBinding,
  type PhoneClaim,
  type SocialOtpSession,
} from '../otp/otp.service.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { RedisService } from '../redis/redis.service.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { UserStatus } from './user-status.enum.js';
import { UsersService } from './users.service.js';

export const CONTACT_PERMISSION = PermissionRegistry.ACCOUNT_CONTACTS_SYNC.code;
const RECOVERY_PROTECTION_HOURS = 24;
const TRANSACTION_TIMEOUTS =
  "SET LOCAL statement_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '10s'";
const operationSchema = z.object({
  phone: z.string().regex(/^\+9639\d{8}$/),
  revision: z.string().regex(/^\d+$/),
});
const emailSchema = z.email().max(254);
const emailOperationSchema = z.object({
  emailTag: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^\d+$/),
});
const updated = { status: 'updated' } as const;

type Actor = { access: AccessContext; identity: JwtIdentity };
type Account = NonNullable<
  Awaited<ReturnType<UsersService['findContactAccount']>>
>;
type PhoneProof = { phone: string; binding: ContactOtpBinding };
type PhoneAuthorization = {
  tokenBinding: string;
  tokenExpiresAt: number;
  social?: SocialOtpSession;
};
type ContactRequest = ReturnType<IdempotencyService['identify']>;
type ContactMutation = {
  field: 'phone' | 'email';
  value: string;
  proofs: readonly PhoneProof[];
  assertFresh: () => void;
};

@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);
  private readonly secret: Buffer;
  private readonly operationPrefix: string;
  private readonly staffConnections: readonly string[];
  private readonly recentAuthenticationEnabled: boolean;
  private readonly socialStepUpEnabled: boolean;
  private readonly googleEmailSyncEnabled: boolean;

  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly auth0: Auth0Service,
    private readonly otp: OtpService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly db: DataSource,
  ) {
    this.secret = Buffer.from(
      config.getOrThrow('OTP_HMAC_SECRET', { infer: true }),
      'hex',
    );
    this.operationPrefix = `min-ela:contacts:operation:v1:${this.tag(['contact-operations'])}`;
    this.staffConnections = config.getOrThrow('AUTH0_STAFF_CONNECTIONS', {
      infer: true,
    });
    this.recentAuthenticationEnabled = config.getOrThrow(
      'AUTH0_RECENT_AUTHENTICATION_ENABLED',
      { infer: true },
    );
    this.socialStepUpEnabled = config.getOrThrow(
      'SOCIAL_CONTACT_STEP_UP_ENABLED',
      {
        infer: true,
      },
    );
    this.googleEmailSyncEnabled = config.getOrThrow(
      'GOOGLE_EMAIL_SYNC_ENABLED',
      {
        infer: true,
      },
    );
  }

  async syncEmail(actor: Actor, auditRequest: AuditRequest) {
    const before = await this.account(actor);
    const { provider, connection } = await this.provider(actor);
    const email = this.verifiedEmail(provider);

    return this.db.transaction(async (manager) => {
      await manager.query(TRANSACTION_TIMEOUTS);
      const current = await this.account(actor, manager);
      if (email === current.user.email.trim().toLowerCase()) {
        return { status: 'unchanged' } as const;
      }
      this.requireCustomer(actor);
      if (this.socialConnection(actor)) {
        this.emailAuthorization(actor, connection);
        this.verifiedGoogleEmail(provider);
        throw this.phoneVerificationRequired();
      }
      this.recent(actor, connection);
      if (before.revision !== current.revision) throw this.staleOperation();
      await this.users.updateContact(manager, current.user.id, 'email', email);
      await this.audit.append(manager, {
        ...userAuditContext(current.user.id, auditRequest),
        eventCategory: 'SECURITY',
        action: 'USER_EMAIL_UPDATED',
        entityType: 'user',
        entityId: current.user.id,
        afterValue: {
          changedFields: ['email'],
          recoveryProtectionHours: RECOVERY_PROTECTION_HOURS,
        },
      });
      this.recent(actor, connection);
      return updated;
    });
  }

  async sendEmailOtp(actor: Actor, existingOperationId?: string) {
    this.requireCustomer(actor);
    this.emailAuthorization(actor, actor.identity.connection);
    const account = await this.account(actor);
    const { provider, connection } = await this.provider(actor);
    const authorization = this.emailAuthorization(actor, connection);
    const email = this.verifiedGoogleEmail(provider);
    const emailTag = this.tag(['email-sync-target', email]);
    if (email === account.user.email.trim().toLowerCase())
      throw this.staleOperation();
    if (await this.users.findByEmail(email)) throw this.contactConflict();

    const operationId = existingOperationId ?? randomUUID();
    const key = this.operationKey(
      actor,
      operationId,
      authorization.tokenBinding,
      'email-sync',
    );
    if (existingOperationId) {
      const operation = await this.loadOperation(
        key,
        emailOperationSchema,
        account,
      );
      if (operation.emailTag !== emailTag) throw this.staleOperation();
    } else {
      await this.storeOperation(
        key,
        { emailTag, revision: account.revision },
        authorization.tokenExpiresAt,
      );
    }

    const proof = this.emailProof(account, operationId, email, authorization);
    this.emailAuthorization(actor, connection);
    return {
      operationId,
      ...(await this.otp.send(
        actor.identity.auth0Id,
        proof.phone,
        proof.binding,
      )),
    };
  }

  async confirmEmail(
    actor: Actor,
    operationId: string,
    code: string,
    key: string | undefined,
    auditRequest: AuditRequest,
  ) {
    this.requireCustomer(actor);
    this.emailAuthorization(actor, actor.identity.connection);
    const { auth0Id } = actor.identity;
    const request = this.idempotency.identify(auth0Id, EMAIL_SYNC_SCOPE, key, [
      operationId,
    ]);
    const account = await this.account(actor);
    const { provider, connection } = await this.provider(actor);
    const authorization = this.emailAuthorization(actor, connection);
    if (await this.replayEmail(request, account)) return updated;

    const operation = await this.loadOperation(
      this.operationKey(
        actor,
        operationId,
        authorization.tokenBinding,
        'email-sync',
      ),
      emailOperationSchema,
      account,
    );
    const email = this.verifiedGoogleEmail(provider);
    if (operation.emailTag !== this.tag(['email-sync-target', email]))
      throw this.staleOperation();
    const proof = this.emailProof(account, operationId, email, authorization);
    try {
      await this.otp.verify(auth0Id, proof.phone, code, proof.binding);
    } catch (error) {
      // Another confirmation can consume the proof between the replay read and verification.
      if (
        error instanceof BusinessException &&
        error.code === 'INVALID_OR_EXPIRED_OTP' &&
        (await this.replayEmail(request, account))
      )
        return updated;
      throw error;
    }

    // Keep provider I/O outside the account lock. The transaction verifies
    // the local revision and leases the exact OTP proof used for this target.
    const latest = await this.provider(actor);
    const assertFresh = () => {
      this.emailAuthorization(actor, latest.connection);
    };
    assertFresh();
    if (email !== this.verifiedGoogleEmail(latest.provider))
      throw this.staleOperation();
    return this.commitContactChange(actor, request, auditRequest, (current) => {
      if (operation.revision !== current.revision) throw this.staleOperation();
      return {
        field: 'email',
        value: email,
        proofs: [proof],
        assertFresh,
      };
    });
  }

  async sendCurrent(actor: Actor, input: string, existingOperationId?: string) {
    const { account, connection } = await this.phoneContext(actor);
    const newPhone = normalizePhoneNumber(input);
    if (newPhone === account.user.phone) {
      throw new BusinessException(
        'PHONE_UNCHANGED',
        'Choose a different phone number',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (await this.users.findByPhone(newPhone)) throw this.contactConflict();

    const operationId = existingOperationId ?? randomUUID();
    const authorization = this.phoneAuthorization(actor, connection);
    const key = this.operationKey(
      actor,
      operationId,
      authorization.tokenBinding,
    );
    if (existingOperationId) {
      const operation = await this.loadOperation(key, operationSchema, account);
      if (operation.phone !== newPhone) throw this.staleOperation();
    } else {
      await this.storeOperation(
        key,
        {
          phone: newPhone,
          revision: account.revision,
        },
        authorization.tokenExpiresAt,
      );
    }

    const proof = this.phoneProof(
      account,
      operationId,
      newPhone,
      'PHONE_CHANGE_CURRENT',
      authorization.social,
    );
    this.phoneAuthorization(actor, connection);
    return {
      operationId,
      ...(await this.otp.send(
        actor.identity.auth0Id,
        proof.phone,
        proof.binding,
      )),
    };
  }

  async sendNew(actor: Actor, operationId: string) {
    const { account, connection } = await this.phoneContext(actor);
    const authorization = this.phoneAuthorization(actor, connection);
    const operation = await this.loadOperation(
      this.operationKey(actor, operationId, authorization.tokenBinding),
      operationSchema,
      account,
    );
    const current = this.phoneProof(
      account,
      operationId,
      operation.phone,
      'PHONE_CHANGE_CURRENT',
      authorization.social,
    );
    await this.requirePhoneProof(actor.identity.auth0Id, current);
    if (await this.users.findByPhone(operation.phone))
      throw this.contactConflict();
    const proof = this.phoneProof(
      account,
      operationId,
      operation.phone,
      'PHONE_CHANGE_NEW',
      authorization.social,
    );
    this.phoneAuthorization(actor, connection);
    return this.otp.send(actor.identity.auth0Id, proof.phone, proof.binding);
  }

  async verifyPhone(
    actor: Actor,
    operationId: string,
    code: string,
    purpose: 'PHONE_CHANGE_CURRENT' | 'PHONE_CHANGE_NEW',
  ): Promise<{ status: 'verified' }> {
    const { account, connection } = await this.phoneContext(actor);
    const authorization = this.phoneAuthorization(actor, connection);
    const operation = await this.loadOperation(
      this.operationKey(actor, operationId, authorization.tokenBinding),
      operationSchema,
      account,
    );
    if (authorization.social && purpose === 'PHONE_CHANGE_NEW') {
      await this.requirePhoneProof(
        actor.identity.auth0Id,
        this.phoneProof(
          account,
          operationId,
          operation.phone,
          'PHONE_CHANGE_CURRENT',
          authorization.social,
        ),
      );
    }
    const proof = this.phoneProof(
      account,
      operationId,
      operation.phone,
      purpose,
      authorization.social,
    );
    this.phoneAuthorization(actor, connection);
    await this.otp.verify(
      actor.identity.auth0Id,
      proof.phone,
      code,
      proof.binding,
    );
    return { status: 'verified' };
  }

  async changePhone(
    actor: Actor,
    operationId: string,
    key: string | undefined,
    auditRequest: AuditRequest,
  ) {
    this.requireCustomer(actor);
    const request = this.idempotency.identify(
      actor.identity.auth0Id,
      PHONE_CHANGE_SCOPE,
      key,
      [operationId],
    );
    const { connection } = await this.provider(actor);
    return this.commitContactChange(
      actor,
      request,
      auditRequest,
      async (account) => {
        const authorization = this.phoneAuthorization(actor, connection);
        const operation = await this.loadOperation(
          this.operationKey(actor, operationId, authorization.tokenBinding),
          operationSchema,
          account,
        );
        return {
          field: 'phone',
          value: operation.phone,
          proofs: [
            this.phoneProof(
              account,
              operationId,
              operation.phone,
              'PHONE_CHANGE_CURRENT',
              authorization.social,
            ),
            this.phoneProof(
              account,
              operationId,
              operation.phone,
              'PHONE_CHANGE_NEW',
              authorization.social,
            ),
          ],
          assertFresh: () => {
            this.phoneAuthorization(actor, connection);
          },
        };
      },
    );
  }

  private async commitContactChange(
    actor: Actor,
    request: ContactRequest,
    auditRequest: AuditRequest,
    authorize: (account: Account) => ContactMutation | Promise<ContactMutation>,
  ) {
    const { auth0Id } = actor.identity;
    const runner = this.db.createQueryRunner();
    const claims: (PhoneProof & { claim: PhoneClaim })[] = [];
    let attemptId: string | undefined;
    let commitStarted = false;
    let rolledBack = false;

    try {
      try {
        await runner.connect();
        await runner.startTransaction('READ COMMITTED');
        const manager = runner.manager;
        await manager.query(TRANSACTION_TIMEOUTS);
        const record = await this.idempotency.begin(manager, request);
        attemptId = record.id;
        const account = await this.account(actor, manager);
        this.idempotency.assertMatchingRequest(record, request);
        const replay = this.idempotency.response(record);
        if (replay) {
          if (record.userId !== account.user.id) throw this.forbidden();
        } else {
          const { field, value, proofs, assertFresh } =
            await authorize(account);
          for (const proof of proofs) {
            const claim = await this.otp.claim(
              auth0Id,
              proof.phone,
              attemptId,
              proof.binding,
            );
            claims.push({ ...proof, claim });
          }
          for (const { claim } of claims) {
            await this.idempotency.recordProofConsumption(
              manager,
              claim.proofId,
            );
          }
          await this.users.updateContact(
            manager,
            account.user.id,
            field,
            value,
          );
          await this.audit.append(manager, {
            ...userAuditContext(account.user.id, auditRequest),
            eventCategory: 'SECURITY',
            entityType: 'user',
            entityId: account.user.id,
            ...(field === 'phone'
              ? {
                  action: 'USER_PHONE_UPDATED',
                  afterValue: {
                    changedFields: ['phone'],
                    workflow: 'phone_change',
                  },
                }
              : {
                  action: 'USER_EMAIL_UPDATED',
                  afterValue: {
                    changedFields: ['email'],
                    recoveryProtectionHours: RECOVERY_PROTECTION_HOURS,
                  },
                }),
          });
          await this.idempotency.complete(
            manager,
            attemptId,
            account.user.id,
            HttpStatus.OK,
            updated,
          );
          await this.otp.assertClaims(auth0Id, attemptId, claims);
          assertFresh();
        }
        commitStarted = true;
        await runner.commitTransaction();
      } catch (error) {
        if (runner.isTransactionActive) {
          try {
            await runner.rollbackTransaction();
            rolledBack = !commitStarted;
          } catch {
            this.logger.warn('Contact rollback could not be confirmed');
          }
        }
        throw error;
      } finally {
        await runner.release().catch(() => {
          this.logger.warn('Contact database connection release failed');
        });
      }
    } catch (error) {
      if (!commitStarted || !attemptId) {
        if (rolledBack && attemptId)
          await this.finishClaims(auth0Id, attemptId, claims, 'release');
        if (error instanceof QueryFailedError) {
          const { code } = error.driverError as { code?: string };
          if (code && ['57014', '55P03', '40001', '40P01'].includes(code)) {
            throw this.retryChange(request.scope);
          }
        }
        throw error;
      }
      const committed = await this.idempotency
        .findCommitted(
          this.db.manager,
          request,
          attemptId,
          claims.map(({ claim }) => claim.proofId),
        )
        .catch(() => null);
      if (!committed) throw this.retryChange(request.scope);
      const account = await this.account(actor).catch((outcome: unknown) => {
        if (outcome instanceof BusinessException) throw outcome;
        throw this.retryChange(request.scope);
      });
      if (committed.userId !== account.user.id) throw this.forbidden();
    }

    if (attemptId)
      await this.finishClaims(auth0Id, attemptId, claims, 'consume');
    return updated;
  }

  private async phoneContext(actor: Actor) {
    this.requireCustomer(actor);
    // Reject missing or expired credentials before any provider call.
    this.phoneAuthorization(actor, actor.identity.connection ?? '');
    const account = await this.account(actor);
    const { connection } = await this.provider(actor);
    this.phoneAuthorization(actor, connection);
    return { account, connection };
  }

  private async account({ access, identity }: Actor, manager?: EntityManager) {
    const account = await this.users.findContactAccount(
      identity.auth0Id,
      manager,
    );
    if (
      !account ||
      account.user.id !== access.userId ||
      access.auth0Id !== identity.auth0Id ||
      account.user.status !== UserStatus.ACTIVE ||
      account.user.roleId !== access.roleId ||
      account.user.role.code !== access.role ||
      access.permission !== CONTACT_PERMISSION ||
      access.scope !== PermissionScope.OWN ||
      (await this.roles.getPermissionScope(
        access.roleId,
        CONTACT_PERMISSION,
        manager,
      )) !== PermissionScope.OWN
    ) {
      throw this.forbidden();
    }
    return account;
  }

  private async provider({ access, identity }: Actor) {
    const connections =
      access.role === RoleCode.CUSTOMER
        ? eligibleCustomerConnections(this.config, identity)
        : identity.connection !== undefined
          ? this.staffConnections
          : undefined;
    if (!connections) throw this.forbidden();
    const provider = await this.auth0.findUserById(identity.auth0Id);
    const trusted = eligibleProviderIdentity(
      provider,
      identity.auth0Id,
      connections,
      identity.connection,
    );
    if (!provider || !trusted) throw this.forbidden();
    return { provider, connection: trusted.connection };
  }

  private requireCustomer({ access }: Actor): void {
    if (access.role !== RoleCode.CUSTOMER) throw this.forbidden();
  }

  private recent(actor: Actor, connection: string) {
    if (!this.recentAuthenticationEnabled) {
      throw new BusinessException(
        'RECENT_AUTHENTICATION_UNAVAILABLE',
        'Recent authentication is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return requireRecentAuthentication(actor.identity, connection);
  }

  private socialConnection({ identity }: Actor) {
    const connection = identity.connection;
    if (
      (connection === 'google-oauth2' || connection === 'apple') &&
      identity.auth0Id.startsWith(`${connection}|`)
    )
      return connection;
  }

  private socialAuthorization({ identity }: Actor): SocialOtpSession {
    if (!this.socialStepUpEnabled) {
      throw new BusinessException(
        'SOCIAL_CONTACT_STEP_UP_UNAVAILABLE',
        'Social contact step-up is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (
      !/^[a-f0-9]{64}$/.test(identity.tokenBinding) ||
      !Number.isSafeInteger(Math.floor(identity.expiresAt * 1000))
    )
      throw this.forbidden();
    if (Date.now() >= identity.expiresAt * 1000) {
      throw new BusinessException(
        'ACCESS_TOKEN_EXPIRED',
        'Access token has expired',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return {
      tokenBinding: identity.tokenBinding,
      tokenExpiresAt: identity.expiresAt,
    };
  }

  private phoneAuthorization(
    actor: Actor,
    connection: string,
  ): PhoneAuthorization {
    const social = this.socialConnection(actor);
    if (social) {
      if (social !== connection) throw this.forbidden();
      const session = this.socialAuthorization(actor);
      return { ...session, social: session };
    }
    const evidence = this.recent(actor, connection);
    return {
      tokenBinding: evidence.tokenBinding,
      tokenExpiresAt: Math.min(
        evidence.authenticatedAt + RECENT_AUTHENTICATION_SECONDS,
        actor.identity.expiresAt,
      ),
    };
  }

  private emailAuthorization(actor: Actor, connection: string | undefined) {
    const social = this.socialConnection(actor);
    if (!social || social !== connection) throw this.forbidden();
    if (social !== 'google-oauth2' || !this.googleEmailSyncEnabled) {
      throw new BusinessException(
        'SOCIAL_EMAIL_SYNC_UNAVAILABLE',
        'Social email changes are unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return this.socialAuthorization(actor);
  }

  private verifiedEmail(provider: Auth0User) {
    const email = emailSchema.safeParse(provider.email?.trim().toLowerCase());
    if (provider.emailVerified !== true || !email.success) {
      throw new BusinessException(
        'EMAIL_VERIFICATION_REQUIRED',
        'Email verification is required',
        HttpStatus.FORBIDDEN,
      );
    }
    return email.data;
  }

  private verifiedGoogleEmail(provider: Auth0User) {
    const email = this.verifiedEmail(provider);
    const domain = email.slice(email.lastIndexOf('@') + 1);
    if (
      domain !== 'gmail.com' &&
      domain !== provider.googleHostedDomain?.toLowerCase()
    ) {
      throw new BusinessException(
        'EMAIL_VERIFICATION_REQUIRED',
        'Email verification is required',
        HttpStatus.FORBIDDEN,
      );
    }
    return email;
  }

  private async replayEmail(request: ContactRequest, account: Account) {
    const record = await this.idempotency.findCompletedRequest(
      this.db.manager,
      request,
    );
    if (!record) return false;
    this.idempotency.assertMatchingRequest(record, request);
    if (record.userId !== account.user.id) throw this.forbidden();
    return this.idempotency.response(record) !== null;
  }

  private async storeOperation<T extends { revision: string }>(
    key: string,
    operation: T,
    expiresAt: number,
  ) {
    const expiryMs = Math.min(
      Math.floor(expiresAt * 1000 - Date.now()),
      900_000,
    );
    if (expiryMs <= 0) throw this.staleOperation();
    const stored = await this.redisOperation(() =>
      this.redis
        .getClient()
        .set(key, JSON.stringify(operation), 'PX', expiryMs, 'NX'),
    );
    if (stored !== 'OK') throw this.staleOperation();
  }

  private async loadOperation<T extends { revision: string }>(
    key: string,
    schema: z.ZodType<T>,
    account: Account,
  ) {
    const operation = await this.redisOperation(async () => {
      const raw = await this.redis.getClient().get(key);
      return raw === null ? null : schema.parse(JSON.parse(raw) as unknown);
    });
    if (!operation || operation.revision !== account.revision)
      throw this.staleOperation();
    return operation;
  }

  private operationKey(
    { access, identity }: Actor,
    operationId: string,
    tokenBinding: string,
    workflow: 'phone-change' | 'email-sync' = 'phone-change',
  ) {
    const tag = this.tag([
      workflow,
      access.userId,
      identity.auth0Id,
      identity.clientId,
      tokenBinding,
      operationId,
    ]);
    return `${this.operationPrefix}:${tag}`;
  }

  private tag(values: readonly string[]) {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify(values))
      .digest('hex');
  }

  private phoneProof(
    { user, revision }: Account,
    operationId: string,
    newPhone: string,
    purpose: 'PHONE_CHANGE_CURRENT' | 'PHONE_CHANGE_NEW',
    social?: SocialOtpSession,
  ): PhoneProof {
    return {
      phone: purpose === 'PHONE_CHANGE_CURRENT' ? user.phone : newPhone,
      binding: {
        purpose,
        userId: user.id,
        operationId,
        currentPhone: user.phone,
        newPhone,
        accountRevision: revision,
        social,
      },
    };
  }

  private emailProof(
    { user, revision }: Account,
    operationId: string,
    targetEmail: string,
    social: SocialOtpSession,
  ): PhoneProof {
    return {
      phone: user.phone,
      binding: {
        purpose: 'EMAIL_SYNC_CURRENT',
        userId: user.id,
        operationId,
        currentPhone: user.phone,
        targetEmail,
        accountRevision: revision,
        social,
      },
    };
  }

  private async requirePhoneProof(auth0Id: string, proof: PhoneProof) {
    if (!(await this.otp.hasProof(auth0Id, proof.phone, proof.binding)))
      throw this.phoneVerificationRequired();
  }

  private async finishClaims(
    auth0Id: string,
    attemptId: string,
    claims: readonly (PhoneProof & { claim: PhoneClaim })[],
    action: 'consume' | 'release',
  ) {
    for (const { phone, binding, claim } of claims) {
      try {
        await this.otp.finishClaim(
          auth0Id,
          phone,
          attemptId,
          claim,
          action,
          binding,
        );
      } catch {
        this.logger.warn(`Contact proof ${action} could not be confirmed`);
      }
    }
  }

  private async redisOperation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw new BusinessException(
        'OTP_SERVICE_UNAVAILABLE',
        'Phone verification is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  private staleOperation() {
    return new BusinessException(
      'CONTACT_OPERATION_STALE',
      'Start a new contact operation',
      HttpStatus.CONFLICT,
    );
  }

  private retryChange(scope: string) {
    if (scope === EMAIL_SYNC_SCOPE) {
      return new BusinessException(
        'EMAIL_SYNC_RETRY',
        'Email sync is temporarily unavailable. Retry with the same Idempotency-Key',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return new BusinessException(
      'CONTACT_CHANGE_RETRY',
      'Phone change is temporarily unavailable. Retry with the same Idempotency-Key',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private phoneVerificationRequired() {
    return new BusinessException(
      'PHONE_VERIFICATION_REQUIRED',
      'Phone verification is required',
      HttpStatus.FORBIDDEN,
    );
  }

  private contactConflict() {
    return new BusinessException(
      'CONTACT_CONFLICT',
      'These contact details are unavailable',
      HttpStatus.CONFLICT,
    );
  }

  private forbidden() {
    return new BusinessException(
      'FORBIDDEN',
      'Access denied',
      HttpStatus.FORBIDDEN,
    );
  }
}
