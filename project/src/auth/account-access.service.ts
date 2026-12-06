import { HttpStatus, Injectable, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { Environment } from '../config/env.validation.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { UserStatus } from '../users/user-status.enum.js';
import { UsersService } from '../users/users.service.js';
import {
  AuthenticationIntent,
  type ProtectedAuthenticationIntent,
} from './access-policy.js';
import type {
  AuthRequest,
  BearerIdentityContext,
  LocalAccountContext,
} from './auth-request.interface.js';
import { eligibleCustomerConnections } from './customer-application.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

type StaffCredential = '__Host-staff_session' | '__Host-staff_flow';
type PresentedCredential = 'none' | 'bearer' | StaffCredential;

@Injectable()
export class AccountAccessService {
  constructor(
    private readonly jwt: JwtAuthGuard,
    private readonly users: UsersService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  async verifyIdentity(
    context: ExecutionContext,
    intent: AuthenticationIntent,
    challengeWhenMissing = false,
  ): Promise<BearerIdentityContext> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const credential = this.selectCredential(request);
    if (challengeWhenMissing && credential === 'none') {
      throw new BusinessException(
        'ACCESS_TOKEN_REQUIRED',
        'Access token is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (
      intent === AuthenticationIntent.STAFF_PROTECTED &&
      credential === 'none'
    )
      throw new BusinessException(
        'AUTH_REQUIRED',
        'Authentication is required',
        HttpStatus.UNAUTHORIZED,
      );

    if (
      (credential !== 'none' && credential !== 'bearer') ||
      (intent !== AuthenticationIntent.CUSTOMER_IDENTITY_ONLY &&
        intent !== AuthenticationIntent.CUSTOMER_PROTECTED &&
        intent !== AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED &&
        intent !== AuthenticationIntent.LEGACY_ACCOUNT_BEARER)
    ) {
      // Staff session and restricted workflow resolvers are unavailable.
      throw this.forbidden();
    }

    // The bearer guard supplies the existing missing-token challenge and caches verified identity for downstream guards.
    delete request.identity;
    await this.jwt.canActivate(context);
    const { identity } = request;
    if (!identity) throw this.forbidden();
    return { kind: 'bearer-identity', identity };
  }

  async admitAccount(
    { identity }: BearerIdentityContext,
    intent: ProtectedAuthenticationIntent,
  ): Promise<LocalAccountContext | null> {
    const account = await this.users.findByAuth0Id(identity.auth0Id);
    if (
      !account ||
      account.status !== UserStatus.ACTIVE ||
      !account.role ||
      account.role.id !== account.roleId ||
      !this.allowsApplication(identity, account.role.code, intent)
    ) {
      return null;
    }
    return { kind: 'local-account', identity, account };
  }

  private allowsApplication(
    identity: JwtIdentity,
    role: RoleCode,
    intent: ProtectedAuthenticationIntent,
  ): boolean {
    switch (intent) {
      case AuthenticationIntent.CUSTOMER_PROTECTED:
      case AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED:
        return (
          role === RoleCode.CUSTOMER &&
          eligibleCustomerConnections(this.config, identity) !== undefined
        );
      case AuthenticationIntent.LEGACY_ACCOUNT_BEARER:
        if (role === RoleCode.CUSTOMER) {
          return (
            eligibleCustomerConnections(this.config, identity) !== undefined
          );
        }
        return (
          Object.values(RoleCode).includes(role) &&
          this.config
            .getOrThrow('AUTH0_STAFF_CLIENT_IDS', { infer: true })
            .includes(identity.clientId) &&
          identity.connection !== undefined &&
          this.config
            .getOrThrow('AUTH0_STAFF_CONNECTIONS', { infer: true })
            .includes(identity.connection)
        );
      default:
        return false;
    }
  }

  selectCredential(request: AuthRequest): PresentedCredential {
    const { authorization, cookie } = request.headers;
    // Node's normalized headers can discard duplicate Authorization fields.
    if ((request.headersDistinct?.authorization?.length ?? 0) > 1) {
      throw this.invalidAuthorizationHeader();
    }

    let staffCredential: StaffCredential | undefined;
    for (const part of cookie?.split(/[;,]/) ?? []) {
      const field = part.trim();
      const separator = field.indexOf('=');
      const [name] = field.split(/[=\t ]/, 1);
      if (name !== '__Host-staff_session' && name !== '__Host-staff_flow') {
        continue;
      }

      const value = field.slice(separator + 1);
      if (authorization !== undefined)
        throw this.invalidAuthorizationHeader(HttpStatus.BAD_REQUEST);
      if (
        staffCredential !== undefined ||
        separator !== name.length ||
        !value ||
        /[^\x21-\x7e]|["\\]/.test(value) ||
        cookie?.includes(',')
      ) {
        throw this.invalidAuthorizationHeader();
      }
      staffCredential = name;
    }
    return staffCredential ?? (authorization === undefined ? 'none' : 'bearer');
  }

  private invalidAuthorizationHeader(
    status = HttpStatus.UNAUTHORIZED,
  ): BusinessException {
    return new BusinessException(
      'INVALID_AUTHORIZATION_HEADER',
      'Invalid authorization header',
      status,
    );
  }

  private forbidden(): BusinessException {
    return new BusinessException(
      'FORBIDDEN',
      'Access denied',
      HttpStatus.FORBIDDEN,
    );
  }
}
