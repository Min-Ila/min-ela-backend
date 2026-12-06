import 'reflect-metadata';
import { HttpStatus, type ExecutionContext } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants.js';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { DataSource, Repository } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppController } from '../../../project/src/app.controller.js';
import { AdminAuditController } from '../../../project/src/audit/admin-audit.controller.js';
import {
  AccessPolicy,
  ActiveAccount,
  AuthenticationIntent,
  RequirePermission,
} from '../../../project/src/auth/access-policy.js';
import { AccessGuard } from '../../../project/src/auth/access.guard.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { AccountAccessService } from '../../../project/src/auth/account-access.service.js';
import type { AuthRequest } from '../../../project/src/auth/auth-request.interface.js';
import { AuthModule } from '../../../project/src/auth/auth.module.js';
import { extractCurrentIdentity } from '../../../project/src/auth/current-identity.decorator.js';
import type { HttpRateLimiter } from '../../../project/src/auth/http-rate-limiter.js';
import { JwtAuthGuard } from '../../../project/src/auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../../project/src/auth/jwt-identity.interface.js';
import type { JwtVerificationService } from '../../../project/src/auth/jwt-verification.service.js';
import { BusinessException } from '../../../project/src/common/exceptions/business.exception.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { CustomerController } from '../../../project/src/customer/customer.controller.js';
import { AddressesController } from '../../../project/src/geography/controllers/addresses.controller.js';
import { AdminAreasController } from '../../../project/src/geography/controllers/admin-areas.controller.js';
import { LocationsController } from '../../../project/src/geography/controllers/locations.controller.js';
import type { Address } from '../../../project/src/geography/entities/address.entity.js';
import { AddressesService } from '../../../project/src/geography/services/addresses.service.js';
import type { AreasService } from '../../../project/src/geography/services/areas.service.js';
import type { CoverageService } from '../../../project/src/geography/services/coverage.service.js';
import { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import type { RolesService } from '../../../project/src/roles/roles.service.js';
import { ContactController } from '../../../project/src/users/contact.controller.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import type { UserEntity } from '../../../project/src/users/user.entity.js';
import { UsersController } from '../../../project/src/users/users.controller.js';
import type { UsersService } from '../../../project/src/users/users.service.js';

const customer: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'customer-client',
  connection: 'customer-connection',
  issuedAt: 100,
  expiresAt: 200,
  tokenBinding: 'fixture-token-binding',
};
const staff: JwtIdentity = {
  ...customer,
  auth0Id: 'auth0|staff',
  clientId: 'staff-client',
  connection: 'staff-connection',
};
const account = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  auth0Id: customer.auth0Id,
  roleId: 5,
  role: { id: 5, code: RoleCode.CUSTOMER },
  status: UserStatus.ACTIVE,
} as UserEntity;
const staffAccount = {
  ...account,
  auth0Id: staff.auth0Id,
  roleId: 1,
  role: { id: 1, code: RoleCode.ADMIN },
} as UserEntity;
const authorization = 'Bearer fixture-token';
const existingProtected = UsersController.prototype.getAccount;

function handlerWith(policy: MethodDecorator) {
  const handler = () => undefined;
  policy({}, 'handler', { value: handler });
  return handler;
}

function httpContext(
  handler: object,
  headers: AuthRequest['headers'] = { authorization },
  headersDistinct?: AuthRequest['headersDistinct'],
) {
  const request = { headers, headersDistinct } as AuthRequest;
  const response = {};
  const context = {
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  return { context, request, response };
}

describe('AccessPolicy and the global AccessGuard', () => {
  const verifyAccessToken =
    vi.fn<JwtVerificationService['verifyAccessToken']>();
  const findByAuth0Id = vi.fn<UsersService['findByAuth0Id']>();
  const getPermissionScope = vi.fn<RolesService['getPermissionScope']>();
  const checkNetwork = vi.fn<HttpRateLimiter['checkNetwork']>();
  const checkIdentity = vi.fn<HttpRateLimiter['checkIdentity']>();
  const jwt = new JwtAuthGuard({
    verifyAccessToken,
  } as unknown as JwtVerificationService);
  const users = { findByAuth0Id } as unknown as UsersService;
  const roles = { getPermissionScope } as unknown as RolesService;
  const limiter = { checkNetwork, checkIdentity } as unknown as HttpRateLimiter;
  const config = new ConfigService<Environment, true>({
    NODE_ENV: 'production',
    AUTH0_CUSTOMER_CLIENT_IDS: [customer.clientId],
    AUTH0_CUSTOMER_CONNECTIONS: ['other-customer-connection'],
    AUTH0_CUSTOMER_CLIENT_CONNECTIONS: {
      [customer.clientId]: ['customer-connection'],
    },
    AUTH0_STAFF_CLIENT_IDS: [staff.clientId],
    AUTH0_STAFF_CONNECTIONS: ['staff-connection'],
  });
  const reflector = new Reflector();
  const guard = new AccessGuard(
    reflector,
    new AccountAccessService(jwt, users, config),
    roles,
    limiter,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    verifyAccessToken.mockResolvedValue(customer);
    findByAuth0Id.mockResolvedValue(account);
    getPermissionScope.mockResolvedValue(PermissionScope.OWN);
  });

  it('keeps one global AccessGuard and wires the account boundary inside AuthModule', () => {
    const providers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AuthModule,
    );
    expect(
      providers.filter(
        (provider) =>
          typeof provider === 'object' &&
          provider !== null &&
          'provide' in provider &&
          provider.provide === APP_GUARD,
      ),
    ).toEqual([{ provide: APP_GUARD, useClass: AccessGuard }]);
    expect(providers).toContain(AccountAccessService);
  });

  it('preserves the public health route even with conflicting credentials', async () => {
    const { context, request } = httpContext(AppController.prototype.live, {
      authorization,
      cookie: '__Host-staff_session=opaque',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.authentication).toBeUndefined();
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('continues applying the network limit on public location resolution', async () => {
    const { context, request, response } = httpContext(
      LocationsController.prototype.resolve,
      {},
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(checkNetwork).toHaveBeenCalledExactlyOnceWith(
      'location-resolve',
      request,
      response,
    );
    expect(checkIdentity).not.toHaveBeenCalled();
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('verifies registration identity and limits it without looking up a local account', async () => {
    const { context, request, response } = httpContext(
      CustomerController.prototype.provision,
      {
        authorization: 'bEaReR   fixture-token',
      },
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(checkNetwork.mock.invocationCallOrder[0]).toBeLessThan(
      verifyAccessToken.mock.invocationCallOrder[0],
    );
    expect(verifyAccessToken).toHaveBeenCalledExactlyOnceWith('fixture-token');
    expect(checkIdentity).toHaveBeenCalledExactlyOnceWith(
      'registration',
      customer.auth0Id,
      response,
    );
    expect(extractCurrentIdentity(undefined, context)).toBe(customer);
    expect(request.authentication).toEqual({
      kind: 'bearer-identity',
      identity: customer,
    });
    expect(request.account).toBeUndefined();
    expect(findByAuth0Id).not.toHaveBeenCalled();
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it('uses the verified subject and the persisted role and OWN grant on /me', async () => {
    const { context, request } = httpContext(existingProtected, {
      authorization,
      cookie:
        'preferences=compact; __Host-staff_session_extra=other; __Host-Staff_flow=other',
    });
    request.body = {
      userId: 'other',
      role: RoleCode.ADMIN,
      permissions: ['*'],
      mfaVerified: true,
    };

    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(jwt.canActivate(context)).resolves.toBe(true);
    expect(verifyAccessToken).toHaveBeenCalledExactlyOnceWith('fixture-token');
    expect(findByAuth0Id).toHaveBeenCalledExactlyOnceWith(customer.auth0Id);
    expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
      account.roleId,
      'account.read',
    );
    expect(request.account).toBe(account);
    expect(request.authentication).toEqual({
      kind: 'local-account',
      identity: customer,
      account,
    });
    expect(request.access).toEqual({
      auth0Id: customer.auth0Id,
      userId: account.id,
      roleId: account.roleId,
      role: RoleCode.CUSTOMER,
      permission: 'account.read',
      scope: PermissionScope.OWN,
    });
    expect(request.identity).not.toHaveProperty('mfaVerified');
  });

  it('uses the existing permission boundary on Customer contact synchronization', async () => {
    const { context } = httpContext(ContactController.prototype.sync);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
      account.roleId,
      'account.contacts.sync',
    );
  });

  it.each([
    'INVALID_ACCESS_TOKEN',
    'ACCESS_TOKEN_EXPIRED',
    'AUTHENTICATION_SERVICE_UNAVAILABLE',
  ])(
    'propagates %s from the verifier without retrying or admitting an account',
    async (code) => {
      const error = new BusinessException(
        code,
        'fixture',
        code === 'AUTHENTICATION_SERVICE_UNAVAILABLE'
          ? HttpStatus.SERVICE_UNAVAILABLE
          : HttpStatus.UNAUTHORIZED,
      );
      verifyAccessToken.mockRejectedValueOnce(error);
      const { context, request } = httpContext(existingProtected, {
        authorization,
        cookie: 'site=customer',
      });
      request.identity = staff;

      await expect(guard.canActivate(context)).rejects.toBe(error);
      expect(verifyAccessToken).toHaveBeenCalledExactlyOnceWith(
        'fixture-token',
      );
      expect(request.identity).toBeUndefined();
      expect(request.authentication).toBeUndefined();
      expect(findByAuth0Id).not.toHaveBeenCalled();
      expect(getPermissionScope).not.toHaveBeenCalled();
    },
  );

  it.each([UserStatus.SUSPENDED, UserStatus.DEACTIVATED, null])(
    'rejects an ineligible account (%s) before consulting RBAC',
    async (status) => {
      findByAuth0Id.mockResolvedValue(status ? { ...account, status } : null);
      const { context, request } = httpContext(existingProtected);

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(request.account).toBeUndefined();
      expect(getPermissionScope).not.toHaveBeenCalled();
    },
  );

  it('requires the verified Customer client and its configured connection for admission', async () => {
    verifyAccessToken.mockResolvedValue({
      ...customer,
      connection: 'other-customer-connection',
    });

    await expect(
      guard.canActivate(httpContext(existingProtected).context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it('rejects a persisted role relation that does not match the account role ID', async () => {
    findByAuth0Id.mockResolvedValue({
      ...account,
      roleId: staffAccount.roleId,
    });

    await expect(
      guard.canActivate(httpContext(existingProtected).context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it.each([
    null,
    PermissionScope.ALL,
    PermissionScope.WAREHOUSE,
    PermissionScope.ASSIGNED,
    PermissionScope.TEAM,
  ])(
    'rejects absent or unsupported grants (%s) for an OWN route',
    async (scope) => {
      getPermissionScope.mockResolvedValue(scope);
      const { context, request } = httpContext(existingProtected);

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(request.access).toBeUndefined();
      expect(request.authentication).toBeUndefined();
    },
  );

  it('passes the persisted Customer ID into the existing address owner predicate', async () => {
    const addressId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const { context, request } = httpContext(
      AddressesController.prototype.findOne,
    );
    const findOne = vi.fn().mockResolvedValue(null);
    const addresses = new AddressesService(
      { findOne } as unknown as Repository<Address>,
      {} as AreasService,
      {} as CoverageService,
      {} as DataSource,
    );
    const controller = new AddressesController(
      addresses,
      new GeographyAccessService(users, roles, new StaffSessionRevalidator()),
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(
      controller.findOne(extractCurrentIdentity(undefined, context), addressId),
    ).rejects.toMatchObject({ code: 'ADDRESS_NOT_FOUND' });
    expect(findOne).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: { id: addressId, userId: account.id } }),
    );
    expect(request.access?.userId).toBe(account.id);
  });

  it.each(['__Host-staff_session=opaque', '__Host-staff_flow=opaque'])(
    'denies the unavailable credential %s on a protected business route',
    async (cookie) => {
      const { context, request } = httpContext(existingProtected, { cookie });

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(request.authentication).toBeUndefined();
      expect(verifyAccessToken).not.toHaveBeenCalled();
      expect(findByAuth0Id).not.toHaveBeenCalled();
    },
  );

  it.each(['__Host-staff_session=opaque', '__Host-staff_flow=opaque'])(
    'rejects bearer combined with %s before verification on identity and protected routes',
    async (cookie) => {
      for (const handler of [
        CustomerController.prototype.status,
        existingProtected,
      ]) {
        const { context } = httpContext(handler, { authorization, cookie });

        await expect(guard.canActivate(context)).rejects.toMatchObject({
          code: 'INVALID_AUTHORIZATION_HEADER',
          status: 400,
        });
      }
      expect(verifyAccessToken).not.toHaveBeenCalled();
    },
  );

  it.each([
    '__Host-staff_session=one; __Host-staff_session=one',
    '__Host-staff_flow=one; __Host-staff_flow=two',
    '__Host-staff_session=one; __Host-staff_flow=two',
    'other=yes, __Host-staff_session=one',
    '__Host-staff_session',
    '__Host-staff_session =one',
    '__Host-staff_session opaque',
    '__Host-staff_session=two words',
    '__Host-staff_flow=',
  ])(
    'rejects duplicate, coalesced or malformed Staff cookies (%s)',
    async (cookie) => {
      const { context } = httpContext(existingProtected, { cookie });

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code: 'INVALID_AUTHORIZATION_HEADER',
      });
      expect(verifyAccessToken).not.toHaveBeenCalled();
    },
  );

  it('rejects duplicate Authorization fields even when Node selected a single value', async () => {
    const { context } = httpContext(
      existingProtected,
      { authorization },
      { authorization: [authorization, 'Bearer second'] },
    );

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'INVALID_AUTHORIZATION_HEADER',
    });
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects unsupported Authorization without treating an unrelated cookie as another mechanism', async () => {
    const { context } = httpContext(existingProtected, {
      authorization: 'Basic fixture',
      cookie: 'other=yes',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'INVALID_AUTHORIZATION_HEADER',
    });
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('keeps Staff session policy closed for both a bearer and a Staff session cookie', async () => {
    const handler = handlerWith(
      ActiveAccount(AuthenticationIntent.STAFF_PROTECTED),
    );
    for (const headers of [
      { authorization },
      { cookie: '__Host-staff_session=opaque' },
    ]) {
      await expect(
        guard.canActivate(httpContext(handler, headers).context),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(findByAuth0Id).not.toHaveBeenCalled();
  });

  it.each([
    AdminAuditController.prototype.listAuditEvents,
    AdminAuditController.prototype.readAuditDetails,
  ])('denies production credentials on the Audit route %s', async (handler) => {
    for (const headers of [
      { authorization: 'Bearer customer' },
      { authorization: 'Bearer legacy-admin' },
      { cookie: '__Host-staff_session=unavailable' },
      { cookie: '__Host-staff_flow=onboarding' },
      { cookie: '__Host-staff_flow=mfa' },
      { cookie: '__Host-staff_flow=recovery' },
      { 'x-role': 'ADMIN', 'x-assurance': 'verified' },
    ]) {
      const { context, request } = httpContext(handler, headers);
      await expect(guard.canActivate(context)).rejects.toMatchObject({
        code:
          !headers.authorization && !headers.cookie
            ? 'AUTH_REQUIRED'
            : 'FORBIDDEN',
      });
      expect(request.authentication).toBeUndefined();
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(findByAuth0Id).not.toHaveBeenCalled();
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it.each([
    AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED,
    AuthenticationIntent.STAFF_MFA_RESTRICTED,
    AuthenticationIntent.STAFF_RECOVERY_RESTRICTED,
    AuthenticationIntent.SESSION_REVOCATION_RESTRICTED,
  ] as const)(
    'keeps %s closed even when its corresponding credential is presented',
    async (intent) => {
      const handler = handlerWith(AccessPolicy({ kind: 'restricted', intent }));
      const cookie =
        intent === AuthenticationIntent.SESSION_REVOCATION_RESTRICTED
          ? '__Host-staff_session=opaque'
          : '__Host-staff_flow=opaque';

      for (const headers of [{ authorization }, { cookie }]) {
        const { context, request } = httpContext(handler, headers);
        await expect(guard.canActivate(context)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        expect(request.authentication).toBeUndefined();
      }
      expect(verifyAccessToken).not.toHaveBeenCalled();
      expect(getPermissionScope).not.toHaveBeenCalled();
    },
  );

  it.each([
    AuthenticationIntent.CUSTOMER_PROTECTED,
    AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED,
  ] as const)(
    'admits a Customer bearer but rejects legacy Staff bearer and workflow cookies for %s',
    async (intent) => {
      const handler = handlerWith(
        RequirePermission('account.read', [PermissionScope.OWN], intent),
      );
      await expect(
        guard.canActivate(httpContext(handler).context),
      ).resolves.toBe(true);

      verifyAccessToken.mockResolvedValueOnce(staff);
      findByAuth0Id.mockResolvedValueOnce(staffAccount);
      await expect(
        guard.canActivate(httpContext(handler).context),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      for (const cookie of [
        '__Host-staff_flow=opaque',
        '__Host-staff_session=opaque',
      ]) {
        await expect(
          guard.canActivate(httpContext(handler, { cookie }).context),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
      expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
        account.roleId,
        'account.read',
      );
      expect(verifyAccessToken).toHaveBeenCalledTimes(2);
    },
  );

  it('denies legacy Geography admission despite client-supplied MFA and role', async () => {
    verifyAccessToken.mockResolvedValue(staff);
    findByAuth0Id.mockResolvedValue(staffAccount);
    getPermissionScope.mockResolvedValue(PermissionScope.ALL);
    const { context, request } = httpContext(
      AdminAreasController.prototype.findAll,
      {
        authorization,
        'x-mfa-verified': 'true',
        'x-role': 'ADMIN',
      },
    );
    request.body = {
      mfaVerified: true,
      sessionAssurance: 'MFA',
      role: 'ADMIN',
      connection: 'staff-connection',
    };

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(request.authentication).toBeUndefined();
    expect(verifyAccessToken).not.toHaveBeenCalled();

    await expect(
      guard.canActivate(
        httpContext(AdminAreasController.prototype.findAll, {}).context,
      ),
    ).rejects.toMatchObject({ code: 'ACCESS_TOKEN_REQUIRED' });
  });

  it('denies a legacy Staff bearer on shared account routes', async () => {
    verifyAccessToken.mockResolvedValue(staff);
    findByAuth0Id.mockResolvedValue(staffAccount);
    const { context, request } = httpContext(existingProtected);
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(request.authentication).toBeUndefined();
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it('preserves the challenge and default denial on unmarked routes', async () => {
    const handler = () => undefined;

    await expect(
      guard.canActivate(httpContext(handler, {}).context),
    ).rejects.toMatchObject({ code: 'ACCESS_TOKEN_REQUIRED' });
    await expect(
      guard.canActivate(httpContext(handler).context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(findByAuth0Id).not.toHaveBeenCalled();
  });

  it.each([
    { kind: 'unknown', intent: AuthenticationIntent.PUBLIC },
    { kind: 'public' },
    { kind: 'identity', intent: AuthenticationIntent.STAFF_PROTECTED },
    { kind: 'account', intent: 'unknown' },
  ])('denies unsupported metadata (%j)', async (policy) => {
    const handler = () => undefined;
    Reflect.defineMetadata(AccessPolicy.KEY, policy, handler);

    await expect(
      guard.canActivate(httpContext(handler).context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(findByAuth0Id).not.toHaveBeenCalled();
  });

  it('denies a malformed scope declaration even when its text matches the persisted grant', async () => {
    const handler = () => undefined;
    Reflect.defineMetadata(
      AccessPolicy.KEY,
      {
        kind: 'permission',
        intent: AuthenticationIntent.CUSTOMER_PROTECTED,
        code: 'account.read',
        scopes: 'OWN',
      },
      handler,
    );

    await expect(
      guard.canActivate(httpContext(handler).context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
