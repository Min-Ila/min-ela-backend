import {
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { Environment } from '../config/env.validation.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { UserStatus } from '../users/user-status.enum.js';
import { UsersService } from '../users/users.service.js';
import { AccessPolicy } from './access-policy.js';
import type { AuthRequest } from './auth-request.interface.js';
import { eligibleCustomerConnections } from './customer-application.js';
import { HttpRateLimiter, RateLimit } from './http-rate-limiter.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtAuthGuard,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly limiter: HttpRateLimiter,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    const policy = this.reflector.get(AccessPolicy, handler);
    const ratePolicy = this.reflector.get(RateLimit, handler);
    const http = context.switchToHttp();
    const request = http.getRequest<AuthRequest>();
    const response = http.getResponse<Response>();

    if (ratePolicy) {
      await this.limiter.checkNetwork(ratePolicy, request, response);
    }
    if (policy?.kind === 'public') return true;

    await this.jwt.canActivate(context);
    const identity = request.identity;
    if (!identity || !policy) throw this.forbidden();

    if (ratePolicy) {
      await this.limiter.checkIdentity(ratePolicy, identity.auth0Id, response);
    }
    if (policy.kind === 'identity') return true;
    if (policy.kind !== 'account' && policy.kind !== 'permission')
      throw this.forbidden();

    const user = await this.users.findByAuth0Id(identity.auth0Id);
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      user.role?.id !== user.roleId ||
      !this.allowsApplication(identity, user.role.code)
    ) {
      throw this.forbidden();
    }

    if (policy.kind === 'permission') {
      const scope = await this.roles.getPermissionScope(
        user.roleId,
        policy.code,
      );
      // Add future scopes only when a feature can enforce their predicates.
      if (
        (scope !== PermissionScope.ALL && scope !== PermissionScope.OWN) ||
        !policy.scopes?.includes(scope)
      ) {
        throw this.forbidden();
      }
      request.access = {
        userId: user.id,
        auth0Id: identity.auth0Id,
        roleId: user.roleId,
        role: user.role.code,
        permission: policy.code,
        scope,
      };
    }

    request.account = user;
    return true;
  }

  private allowsApplication(identity: JwtIdentity, role: RoleCode): boolean {
    if (role === RoleCode.CUSTOMER) {
      return eligibleCustomerConnections(this.config, identity) !== undefined;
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
  }

  private forbidden(): BusinessException {
    return new BusinessException(
      'FORBIDDEN',
      'Access denied',
      HttpStatus.FORBIDDEN,
    );
  }
}
