import 'reflect-metadata';
import type { Server } from 'node:http';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AccessPolicy,
  AuthenticationIntent,
  type ProtectedAuthenticationIntent,
} from '../../../project/src/auth/access-policy.js';
import { AccessGuard } from '../../../project/src/auth/access.guard.js';
import { AccountAccessService } from '../../../project/src/auth/account-access.service.js';
import type {
  AuthRequest,
  AuthenticationContext,
  BearerIdentityContext,
} from '../../../project/src/auth/auth-request.interface.js';
import { JwtAuthGuard } from '../../../project/src/auth/jwt-auth.guard.js';
import type { JwtVerificationService } from '../../../project/src/auth/jwt-verification.service.js';
import { HttpRateLimiter } from '../../../project/src/auth/http-rate-limiter.js';
import { configureApp } from '../../../project/src/config/configure-app.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { PermissionsController } from '../../../project/src/permissions/permissions.controller.js';
import { PermissionsService } from '../../../project/src/permissions/permissions.service.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RbacInspectionGuard } from '../../../project/src/roles/rbac-inspection.guard.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RolesController } from '../../../project/src/roles/roles.controller.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import type { UsersService } from '../../../project/src/users/users.service.js';

const rolesPath = '/v1/admin/roles';
const permissionsPath = '/v1/admin/permissions';
const operations = [
  [rolesPath, 'roles.read', RolesController.prototype.findAll],
  [
    permissionsPath,
    'permissions.read',
    PermissionsController.prototype.findAll,
  ],
  [
    `${rolesPath}/1/permissions`,
    'roles.permissions.read',
    RolesController.prototype.getRolePermissions,
  ],
] as const;

const identity: BearerIdentityContext = {
  kind: 'bearer-identity',
  identity: {
    auth0Id: 'auth0|fixture-admin',
    clientId: 'staff-app',
    connection: 'staff-connection',
    issuedAt: 1,
    expiresAt: 2,
    tokenBinding: 'fixture-token-binding',
  },
};
const admin = Object.assign(new UserEntity(), {
  id: 'fixture-admin',
  auth0Id: identity.identity.auth0Id,
  roleId: 1,
  role: { id: 1, code: RoleCode.ADMIN, name: 'Stored Admin' },
  status: UserStatus.ACTIVE,
});
const cookie = '__Host-staff_session=trusted-fixture';

describe('Dormant RBAC inspection policy', () => {
  let app: NestExpressApplication<Server>;
  let admittedAccount: UserEntity;
  const verifyAccessToken =
    vi.fn<JwtVerificationService['verifyAccessToken']>();
  const findByAuth0Id = vi.fn<UsersService['findByAuth0Id']>();
  const getPermissionScope = vi.fn<RolesService['getPermissionScope']>();
  const roles = {
    getPermissionScope,
    findAll: vi.fn<RolesService['findAll']>(),
    getRoleWithPermissions: vi.fn<RolesService['getRoleWithPermissions']>(),
  };
  const permissions = {
    findPaginated: vi.fn<PermissionsService['findPaginated']>(),
  };
  const http = () => request(app.getHttpServer());
  const inspect = (path: string) => http().get(path).set('Cookie', cookie);

  beforeAll(async () => {
    const config = new ConfigService<Environment, true>({
      NODE_ENV: 'test',
      SWAGGER_ENABLED: false,
      TRUSTED_PROXY_ADDRESSES: [],
      HTTP_BODY_LIMIT_BYTES: 65536,
      CORS_ALLOW_CREDENTIALS: false,
    });
    const production = new AccountAccessService(
      new JwtAuthGuard({
        verifyAccessToken,
      } as unknown as JwtVerificationService),
      { findByAuth0Id } as unknown as UsersService,
      config,
    );
    const module = await Test.createTestingModule({
      controllers: [RolesController, PermissionsController],
      providers: [
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: ConfigService, useValue: config },
        { provide: RolesService, useValue: roles },
        { provide: PermissionsService, useValue: permissions },
        { provide: HttpRateLimiter, useValue: {} },
        {
          provide: AccountAccessService,
          useValue: {
            verifyIdentity(
              context: ExecutionContext,
              intent: AuthenticationIntent,
            ) {
              const { headers } = context
                .switchToHttp()
                .getRequest<AuthRequest>();
              if (
                intent === AuthenticationIntent.STAFF_PROTECTED &&
                headers.cookie === cookie &&
                !headers.authorization
              ) {
                return identity;
              }
              return production.verifyIdentity(context, intent);
            },
            admitAccount(
              verified: BearerIdentityContext,
              intent: ProtectedAuthenticationIntent,
            ) {
              if (
                verified === identity &&
                intent === AuthenticationIntent.STAFF_PROTECTED
              ) {
                return {
                  kind: 'staff-session',
                  sessionId: 'trusted-fixture',
                  account: admittedAccount,
                } satisfies AuthenticationContext;
              }
              return production.admitAccount(verified, intent);
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication<Server>>({
      logger: false,
    });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    admittedAccount = admin;
    getPermissionScope.mockResolvedValue(PermissionScope.ALL);
    roles.findAll.mockResolvedValue([admin.role]);
    roles.getRoleWithPermissions.mockResolvedValue({
      role: admin.role,
      permissions: [],
    });
    permissions.findPaginated.mockImplementation(
      async (page = 1, limit = 20) => ({
        items: [],
        total: 0,
        totalPages: 0,
        page,
        limit,
      }),
    );
  });

  it.each(operations)(
    'uses the exact Staff policy and no-store on %s',
    async (path, code, handler) => {
      expect(new Reflector().get(AccessPolicy, handler)).toEqual({
        kind: 'permission',
        code,
        scopes: [PermissionScope.ALL],
        intent: AuthenticationIntent.STAFF_PROTECTED,
      });
      await inspect(path).expect(200).expect('Cache-Control', 'no-store');
      expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
        admin.roleId,
        code,
      );
    },
  );

  it.each(operations)(
    'independently denies a missing grant on %s',
    async (path, code) => {
      getPermissionScope.mockImplementation(async (_roleId, storedCode) =>
        storedCode === code ? null : PermissionScope.ALL,
      );
      await inspect(path).expect(403).expect('Cache-Control', 'no-store');
      for (const [otherPath] of operations) {
        if (otherPath !== path) await inspect(otherPath).expect(200);
      }
    },
  );

  it.each([
    PermissionScope.OWN,
    PermissionScope.WAREHOUSE,
    PermissionScope.ASSIGNED,
    PermissionScope.TEAM,
  ])('denies %s grants on all three operations', async (scope) => {
    getPermissionScope.mockResolvedValue(scope);
    for (const [path] of operations) await inspect(path).expect(403);
    expect(roles.findAll).not.toHaveBeenCalled();
    expect(roles.getRoleWithPermissions).not.toHaveBeenCalled();
    expect(permissions.findPaginated).not.toHaveBeenCalled();
  });

  it('denies caller claims, Customer and legacy Admin bearers, and unsupported Staff credentials', async () => {
    const credentials: Record<string, string>[] = [
      {},
      { Authorization: 'Bearer customer' },
      { Authorization: 'Bearer legacy-admin' },
      { Cookie: '__Host-staff_session=unsupported' },
      ...['onboarding', 'mfa', 'recovery'].map((flow) => ({
        Cookie: `__Host-staff_flow=${flow}`,
      })),
    ];
    for (const credentialsVariant of credentials) {
      const anonymous = Object.keys(credentialsVariant).length === 0;
      for (const [path] of operations) {
        await http()
          .get(path)
          .set(credentialsVariant)
          .set('X-Role', 'ADMIN')
          .set('X-MFA-Verified', 'true')
          .expect(anonymous ? 401 : 403, {
            error: {
              code: anonymous ? 'AUTH_REQUIRED' : 'FORBIDDEN',
              message: anonymous
                ? 'Authentication is required'
                : 'Access denied',
              details: [],
            },
          });
      }
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(findByAuth0Id).not.toHaveBeenCalled();
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it.each([
    { status: UserStatus.SUSPENDED },
    { status: UserStatus.DEACTIVATED },
    { role: { id: 1, code: RoleCode.OPERATIONS, name: 'Operations' } },
    { roleId: 2 },
  ])(
    'rejects an admitted account without current active Admin authority (%j)',
    async (change) => {
      admittedAccount = Object.assign(new UserEntity(), admin, change);
      for (const [path] of operations) await inspect(path).expect(403);
      expect(roles.findAll).not.toHaveBeenCalled();
      expect(roles.getRoleWithPermissions).not.toHaveBeenCalled();
      expect(permissions.findPaginated).not.toHaveBeenCalled();
    },
  );

  it('rejects an access context proving a different permission', () => {
    const guard = new RbacInspectionGuard(new Reflector());
    const context = {
      getHandler: () => RolesController.prototype.findAll,
      switchToHttp: () => ({
        getRequest: () => ({
          authentication: {
            kind: 'staff-session',
            sessionId: 'fixture',
            account: admin,
          },
          access: {
            userId: admin.id,
            roleId: admin.roleId,
            role: RoleCode.ADMIN,
            permission: 'roles.permissions.read',
            scope: PermissionScope.ALL,
          },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(context)).toThrow('Forbidden');
  });

  it.each([1, 2_147_483_647])('accepts role ID %s', async (id) => {
    await inspect(`${rolesPath}/${id}/permissions`).expect(200);
    expect(roles.getRoleWithPermissions).toHaveBeenCalledExactlyOnceWith(id);
  });

  it.each([
    'abc',
    '1.5',
    '1e0',
    '1.0',
    '0x1',
    '0',
    '-1',
    '%2B1',
    '1%0A',
    '2147483648',
    '9007199254740993',
  ])('rejects invalid role ID %s before querying', async (id) => {
    await inspect(`${rolesPath}/${id}/permissions`).expect(400, {
      error: { code: 'BAD_REQUEST', message: 'Invalid request', details: [] },
    });
    expect(roles.getRoleWithPermissions).not.toHaveBeenCalled();
  });

  it('keeps the existing HTTP query bounds and safe-integer validation', async () => {
    await inspect(permissionsPath)
      .query({ page: '9007199254740991', limit: '1', search: ' a_% ' })
      .expect(200);
    expect(permissions.findPaginated).toHaveBeenCalledExactlyOnceWith(
      Number.MAX_SAFE_INTEGER,
      1,
      ' a_% ',
    );
    permissions.findPaginated.mockClear();
    for (const query of [
      { page: '9007199254740992' },
      { page: '0' },
      { page: '1.5' },
      { limit: '0' },
      { limit: '101' },
      { search: 's'.repeat(101) },
    ]) {
      const response = await inspect(permissionsPath).query(query).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(permissions.findPaginated).not.toHaveBeenCalled();
  });
});
