import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, QueryFailedError } from 'typeorm';
import { z } from 'zod';

import { type AuditRequest, userAuditContext } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import { eligibleCustomerConnections } from '../auth/customer-application.js';
import type { JwtIdentity } from '../auth/jwt-identity.interface.js';
import { Auth0Service } from '../auth0/auth0.service.js';
import { eligibleProviderIdentity } from '../auth0/auth0-user.interface.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { normalizePhoneNumber } from '../common/utils/phone-number.js';
import type { Environment } from '../config/env.validation.js';
import {
  CUSTOMER_PROVISION_SCOPE,
  IdempotencyService,
} from '../idempotency/idempotency.service.js';
import { OtpService, type RegistrationPhoneClaim } from '../otp/otp.service.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { toMeView, type MeView } from '../users/dto/account.dto.js';
import type { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import { UsersService } from '../users/users.service.js';
import type { ProvisionCustomerDto } from './dto/registration.dto.js';

const emailSchema = z.email().max(254);

@Injectable()
export class CustomerService {
  private readonly logger = new Logger(CustomerService.name);
  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly auth0: Auth0Service,
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly db: DataSource,
  ) {}

  async registrationStatus(identity: JwtIdentity, input?: string) {
    const phone = input === undefined ? undefined : normalizePhoneNumber(input);
    const email = await this.customerEmail(identity);
    const account = await this.users.findByAuth0Id(identity.auth0Id);
    this.assertEligibleAccount(account);
    if (!email) return { status: 'EMAIL_VERIFICATION_REQUIRED' };
    if (account) return { status: 'COMPLETED' };
    if (
      phone &&
      (await this.otp.hasVerifiedRegistrationPhone(identity.auth0Id, phone))
    ) {
      return { status: 'READY_TO_PROVISION' };
    }
    return { status: 'PHONE_VERIFICATION_REQUIRED' };
  }

  async sendOtp(identity: JwtIdentity, input: string) {
    const phone = await this.eligiblePhone(identity, input);
    return this.otp.sendRegistrationOtp(identity.auth0Id, phone);
  }

  async verifyOtp(
    identity: JwtIdentity,
    input: string,
    code: string,
  ): Promise<void> {
    const phone = await this.eligiblePhone(identity, input);
    await this.otp.verifyRegistrationOtp(identity.auth0Id, phone, code);
  }

  async provision(
    identity: JwtIdentity,
    key: string | undefined,
    input: ProvisionCustomerDto,
    auditRequest: AuditRequest,
  ): Promise<{ status: number; body: MeView }> {
    const { auth0Id } = identity;
    const { firstName, lastName } = input;
    const phone = normalizePhoneNumber(input.phone);
    const request = this.idempotency.identify(
      auth0Id,
      CUSTOMER_PROVISION_SCOPE,
      key,
      [firstName, lastName, phone],
    );
    const email = this.requireVerifiedEmail(await this.customerEmail(identity));

    const runner = this.db.createQueryRunner();
    let attemptId: string | undefined;
    let claim: RegistrationPhoneClaim | undefined;
    let commitStarted = false;
    let rolledBack = false;
    let result: { status: number; body: MeView };

    try {
      try {
        await runner.connect();
        await runner.startTransaction('READ COMMITTED');
        const manager = runner.manager;
        await manager.query(
          "SET LOCAL statement_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '10s'",
        );
        const record = await this.idempotency.begin(manager, request);
        attemptId = record.id;
        const account = await this.users.findByAuth0Id(auth0Id, manager);
        this.assertEligibleAccount(account);
        this.idempotency.assertMatchingRequest(record, request);
        const replay = this.idempotency.response(record);
        if (replay) {
          if (!account || account.id !== record.userId)
            throw this.registrationConflict();
          result = {
            status: replay.status,
            body: toMeView(account, input),
          };
        } else {
          if (account) throw this.registrationConflict();
          const role = await this.roles.getByCodeOrThrow(
            RoleCode.CUSTOMER,
            manager,
          );
          claim = await this.otp.claimRegistrationPhone(
            auth0Id,
            phone,
            attemptId,
          );
          await this.idempotency.recordProofConsumption(manager, claim.proofId);
          const user = await this.users.createAccount(manager, {
            auth0Id,
            email,
            phone,
            firstName,
            lastName,
            role,
          });
          await this.audit.append(manager, {
            ...userAuditContext(user.id, auditRequest),
            eventCategory: 'SECURITY',
            action: 'USER_CREATED',
            entityType: 'user',
            entityId: user.id,
            afterValue: { role: role.code, status: user.status },
          });
          result = { status: HttpStatus.CREATED, body: toMeView(user) };
          await this.idempotency.complete(
            manager,
            attemptId,
            user.id,
            result.status,
            { status: 'provisioned' },
          );

          // PostgreSQL already owns both the unique proof and account writes.
          // Validity at this checkpoint authorizes committing those exact writes.
          await this.otp.assertRegistrationPhoneClaim(
            auth0Id,
            phone,
            attemptId,
            claim,
          );
        }
        commitStarted = true;
        await runner.commitTransaction();
      } catch (error) {
        if (runner.isTransactionActive) {
          try {
            await runner.rollbackTransaction();
            rolledBack = !commitStarted;
          } catch {
            this.logger.warn('Registration rollback could not be confirmed');
          }
        }
        throw error;
      } finally {
        await runner.release().catch(() => {
          this.logger.warn('Registration database connection release failed');
        });
      }
    } catch (error) {
      if (!commitStarted || !attemptId) {
        if (rolledBack && attemptId && claim)
          await this.finishClaim(auth0Id, phone, attemptId, claim, 'release');
        if (error instanceof QueryFailedError) {
          const { code } = error.driverError as { code?: string };
          if (code && ['57014', '55P03', '40001', '40P01'].includes(code))
            throw this.retryRegistration();
        }
        throw error;
      }

      // A failed COMMIT response is ambiguous. Absence of a visible result is
      // insufficient to release the claim. A retry serializes on the same key.
      const committed = await this.idempotency
        .findCommitted(
          this.db.manager,
          request,
          attemptId,
          claim ? [claim.proofId] : [],
        )
        .catch(() => null);
      if (!committed) throw this.retryRegistration();
      const account = await this.users.findByAuth0Id(auth0Id).catch(() => {
        throw this.retryRegistration();
      });
      this.assertEligibleAccount(account);
      if (!account || account.id !== committed.userId)
        throw this.registrationConflict();
      const recovered = this.idempotency.response(committed);
      if (!recovered) throw this.retryRegistration();
      result = {
        status: recovered.status,
        body: toMeView(account, input),
      };
    }

    if (attemptId && claim)
      await this.finishClaim(auth0Id, phone, attemptId, claim, 'consume');
    return result;
  }

  private async customerEmail(identity: JwtIdentity): Promise<string | null> {
    const connections = eligibleCustomerConnections(this.config, identity);
    if (!connections) throw this.ineligible();
    const user = await this.auth0.findUserById(identity.auth0Id);
    if (
      !user ||
      !eligibleProviderIdentity(
        user,
        identity.auth0Id,
        connections,
        identity.connection,
      )
    ) {
      throw this.ineligible();
    }

    const email = emailSchema.safeParse(user.email?.trim().toLowerCase());
    return user.emailVerified === true && email.success ? email.data : null;
  }

  private async eligiblePhone(
    identity: JwtIdentity,
    input: string,
  ): Promise<string> {
    const phone = normalizePhoneNumber(input);
    const email = await this.customerEmail(identity);
    const account = await this.users.findByAuth0Id(identity.auth0Id);
    this.assertEligibleAccount(account);
    const verifiedEmail = this.requireVerifiedEmail(email);
    if (account) throw this.registrationConflict();
    const [emailOwner, phoneOwner] = await Promise.all([
      this.users.findByEmail(verifiedEmail),
      this.users.findByPhone(phone),
    ]);
    if (emailOwner || phoneOwner) throw this.registrationConflict();
    return phone;
  }

  private assertEligibleAccount(account: UserEntity | null): void {
    if (
      account &&
      (account.status !== UserStatus.ACTIVE ||
        account.role?.code !== RoleCode.CUSTOMER)
    )
      throw this.ineligible();
  }

  private requireVerifiedEmail(email: string | null): string {
    if (!email) {
      throw new BusinessException(
        'EMAIL_VERIFICATION_REQUIRED',
        'Email verification is required',
        HttpStatus.FORBIDDEN,
      );
    }
    return email;
  }

  private async finishClaim(
    auth0Id: string,
    phone: string,
    attemptId: string,
    claim: RegistrationPhoneClaim,
    action: 'release' | 'consume',
  ): Promise<void> {
    try {
      await this.otp.finishRegistrationPhoneClaim(
        auth0Id,
        phone,
        attemptId,
        claim,
        action,
      );
    } catch {
      this.logger.warn(`Registration proof ${action} could not be confirmed`);
    }
  }

  private ineligible() {
    return new BusinessException(
      'CUSTOMER_IDENTITY_INELIGIBLE',
      'This identity cannot register a customer account',
      HttpStatus.FORBIDDEN,
    );
  }

  private registrationConflict() {
    return new BusinessException(
      'REGISTRATION_CONFLICT',
      'An account cannot be registered with these details',
      HttpStatus.CONFLICT,
    );
  }

  private retryRegistration() {
    return new BusinessException(
      'REGISTRATION_RETRY',
      'Registration is temporarily unavailable. Retry with the same Idempotency-Key',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
