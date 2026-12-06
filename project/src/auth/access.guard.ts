import {
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

import {
  ADMIN_RELEASE_POLICY,
  RequireAdminRelease,
  productionAdminRelease,
  type AdminRelease,
} from '../admin/admin-release.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { AccessPolicy, AuthenticationIntent } from './access-policy.js';
import { AccountAccessService } from './account-access.service.js';
import type { AuthRequest } from './auth-request.interface.js';
import { HttpRateLimiter, RateLimit } from './http-rate-limiter.js';
import { StaffSessions } from './staff-sessions.js';
import { StaffBrowserFlows } from './staff-browser-flows.js';
import { setStaffCeremonyHeaders } from './staff-browser.js';
import { revalidateStaffGrant } from './staff-session-revalidator.js';

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly accounts: AccountAccessService,
    private readonly roles: RolesService,
    private readonly limiter: HttpRateLimiter,
    @Optional() private readonly sessions?: StaffSessions,
    @Optional() private readonly flows?: StaffBrowserFlows,
    @Optional()
    @Inject(ADMIN_RELEASE_POLICY)
    private readonly adminRelease: AdminRelease = productionAdminRelease,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    const policy = this.reflector.get(AccessPolicy, handler);
    const ratePolicy = this.reflector.get(RateLimit, handler);
    const http = context.switchToHttp();
    const request = http.getRequest<AuthRequest>();
    const response = http.getResponse<Response>();

    if (ratePolicy?.startsWith('staff-')) setStaffCeremonyHeaders(response);
    if (ratePolicy) {
      await this.limiter.checkNetwork(ratePolicy, request, response);
    }
    if (
      policy?.kind === 'public' &&
      policy.intent === AuthenticationIntent.PUBLIC
    ) {
      return true;
    }
    if (policy === undefined) {
      // Preserve the authentication challenge for unmarked routes before denying.
      await this.accounts.verifyIdentity(
        context,
        AuthenticationIntent.CUSTOMER_IDENTITY_ONLY,
      );
      throw this.forbidden();
    }
    if (
      policy?.kind !== 'identity' &&
      policy?.kind !== 'account' &&
      policy?.kind !== 'permission' &&
      policy?.kind !== 'restricted'
    ) {
      throw this.forbidden();
    }
    if (
      policy.kind === 'identity' &&
      policy.intent !== AuthenticationIntent.CUSTOMER_IDENTITY_ONLY
    ) {
      throw this.forbidden();
    }

    if (policy.kind === 'restricted' && this.sessions?.isReleased()) {
      if (
        policy.intent === AuthenticationIntent.SESSION_REVOCATION_RESTRICTED
      ) {
        const sessionId = this.sessions.assertLogoutRequest(request, response);
        if (ratePolicy)
          await this.limiter.checkIdentity(ratePolicy, sessionId, response);
      } else {
        if (
          !this.flows ||
          policy.intent === AuthenticationIntent.STAFF_RECOVERY_RESTRICTED
        )
          throw this.forbidden();
        const flow = await this.flows.browser(request, response, 'unsafe');
        if (
          policy.intent === AuthenticationIntent.STAFF_MFA_RESTRICTED &&
          (!flow.state.proven?.account ||
            flow.state.proven.account.recoveryMarkerId)
        )
          throw this.forbidden();
        request.staffFlow = flow;
      }
      request.authentication = {
        kind: 'staff-restricted',
        intent: policy.intent,
      };
      return true;
    }

    const combined =
      policy.kind === 'permission' &&
      policy.staffSessionWhenReleased &&
      this.sessions?.isReleased();
    const intent = combined
      ? AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED
      : policy.intent;
    if (
      this.sessions?.isReleased() &&
      (intent === AuthenticationIntent.STAFF_PROTECTED ||
        intent === AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED) &&
      this.accounts.selectCredential(request) === '__Host-staff_session'
    ) {
      const session = await this.sessions.resolve(request, response);
      const { account } = session;
      const release = this.reflector.getAllAndOverride(RequireAdminRelease, [
        handler,
        context.getClass(),
      ]);
      if (release && !this.adminRelease[release]) throw this.forbidden();
      if (policy.kind !== 'permission' && policy.kind !== 'account')
        throw this.forbidden();
      if (ratePolicy)
        await this.limiter.checkIdentity(
          ratePolicy,
          ratePolicy === 'staff-session' ? session.sessionId : account.id,
          response,
        );
      if (policy.kind === 'permission') {
        const scope = await this.roles.getPermissionScope(
          account.roleId,
          policy.code,
        );
        if (
          (scope !== PermissionScope.ALL && scope !== PermissionScope.OWN) ||
          !policy.scopes.includes(scope) ||
          (intent === AuthenticationIntent.STAFF_PROTECTED &&
            scope === PermissionScope.ALL &&
            account.role.code !== RoleCode.ADMIN)
        )
          throw this.forbidden();
        request.access = {
          userId: account.id,
          auth0Id: account.auth0Id,
          roleId: account.roleId,
          role: account.role.code,
          permission: policy.code,
          scope,
        };
        const sessions = this.sessions;
        request.revalidateStaffWrite = async (manager) => {
          const currentAccount = await manager.findOne(UserEntity, {
            where: { id: account.id },
            lock: { mode: 'pessimistic_read' },
          });
          if (
            !currentAccount ||
            currentAccount.roleId !== account.roleId ||
            currentAccount.status !== UserStatus.ACTIVE
          )
            throw this.forbidden();
          if (
            !(await revalidateStaffGrant(
              manager,
              session,
              this.roles,
              sessions,
              policy.code,
              scope,
            ))
          )
            throw this.forbidden();
        };
      }
      request.account = account;
      request.authentication = session;
      return true;
    }

    const bearer =
      policy.kind === 'permission' && policy.challengeWhenMissing
        ? await this.accounts.verifyIdentity(context, intent, true)
        : await this.accounts.verifyIdentity(context, intent);
    if (policy.kind === 'restricted') throw this.forbidden();
    const { identity } = bearer;
    if (ratePolicy) {
      await this.limiter.checkIdentity(ratePolicy, identity.auth0Id, response);
    }
    if (policy.kind === 'identity') {
      request.authentication = bearer;
      return true;
    }

    const admitted = await this.accounts.admitAccount(
      bearer,
      combined
        ? AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED
        : policy.intent,
    );
    if (!admitted) throw this.forbidden();
    const { account: user } = admitted;

    if (policy.kind === 'permission') {
      const scope = await this.roles.getPermissionScope(
        user.roleId,
        policy.code,
      );
      // Add future scopes only when a feature can enforce their predicates.
      if (
        (scope !== PermissionScope.ALL && scope !== PermissionScope.OWN) ||
        !Array.isArray(policy.scopes) ||
        !policy.scopes.includes(scope)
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
    request.authentication = admitted;
    return true;
  }

  private forbidden(): BusinessException {
    return new BusinessException(
      'FORBIDDEN',
      'Access denied',
      HttpStatus.FORBIDDEN,
    );
  }
}
