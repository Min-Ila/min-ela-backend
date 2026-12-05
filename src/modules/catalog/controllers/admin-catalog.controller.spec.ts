import { ForbiddenException } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { EntityManager } from 'typeorm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { adminStaffAdmission } from '../../../../test/support/admin-customer-fixtures.js';
import { httpTestConfig } from '../../../../test/support/http.js';
import { AuditCorrelation } from '../../../audit/audit-event.js';
import { AccessGuard } from '../../../auth/access.guard.js';
import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../../auth/access-policy.js';
import { AccountAccessService } from '../../../auth/account-access.service.js';
import { HttpRateLimiter } from '../../../auth/http-rate-limiter.js';
import { JwtVerificationService } from '../../../auth/jwt-verification.service.js';
import { StaffSessionRevalidator } from '../../../auth/staff-session-revalidator.js';
import { configureApp } from '../../../config/configure-app.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserEntity } from '../../../users/user.entity.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import { UsersService } from '../../../users/users.service.js';
import { PackagesService } from '../packages.service.js';
import { ServiceComponentsService } from '../service-components.service.js';
import { ServicesService } from '../services.service.js';
import { AdminCatalogController } from './admin-catalog.controller.js';
import { CatalogAccessService } from './admin-catalog.guard.js';

const account = Object.assign(new UserEntity(), {
  id: randomUUID(),
  auth0Id: 'auth0|fixture',
  roleId: 1,
  role: { id: 1, code: RoleCode.ADMIN },
  status: UserStatus.ACTIVE,
});
const sessionId = randomUUID();
const authentication = { kind: 'staff-session', sessionId, account } as const;
const identity = {
  auth0Id: account.auth0Id,
  clientId: 'fixture',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'fixture',
};
const staff = adminStaffAdmission();
const cookie = staff.attach(sessionId, account, identity);
const verifyAccessToken = vi.fn();
const getPermissionScope = vi.fn().mockResolvedValue(PermissionScope.ALL);
const listAdminPackages = vi.fn().mockResolvedValue([]);
const updatePackage = vi.fn().mockResolvedValue({ id: 1 });
const operations = [
  ['listServices', 'get', 'services', 'catalog.services.read'],
  ['updateService', 'patch', 'services/1', 'catalog.services.update'],
  ['listComponents', 'get', 'service-components', 'catalog.components.read'],
  [
    'updateComponent',
    'patch',
    'service-components/1',
    'catalog.components.update',
  ],
  ['listPackages', 'get', 'packages', 'catalog.packages.read'],
  ['updatePackage', 'patch', 'packages/1', 'catalog.packages.update'],
] as const;
let app: NestExpressApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [AdminCatalogController],
    providers: [
      httpTestConfig,
      { provide: APP_GUARD, useClass: AccessGuard },
      {
        provide: AccountAccessService,
        useFactory: staff.provider.factory,
        inject: staff.provider.inject,
      },
      { provide: UsersService, useValue: {} },
      { provide: HttpRateLimiter, useValue: {} },
      { provide: RolesService, useValue: { getPermissionScope } },
      { provide: JwtVerificationService, useValue: { verifyAccessToken } },
      { provide: ServicesService, useValue: {} },
      { provide: ServiceComponentsService, useValue: {} },
      {
        provide: PackagesService,
        useValue: { listAdminPackages, updatePackage },
      },
    ],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
});

afterAll(async () => app?.close());

it('registers six Swagger operations and binds numeric and false filters', async () => {
  const { paths } = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().build(),
  );
  for (const [collection, id] of [
    ['services', 'serviceId'],
    ['service-components', 'componentId'],
    ['packages', 'packageId'],
  ]) {
    expect(paths['/v1/admin/' + collection]?.get).toBeDefined();
    expect(
      paths['/v1/admin/' + collection + '/{' + id + '}']?.patch,
    ).toBeDefined();
  }
  await request(app.getHttpServer())
    .get('/v1/admin/packages?serviceId=8&isActive=false')
    .set('Cookie', cookie)
    .expect(200, []);
  expect(listAdminPackages).toHaveBeenLastCalledWith({
    serviceId: 8,
    isActive: false,
  });
});

it.each(operations)(
  '%s requires its independent Staff Admin ALL grant',
  async (handler, verb, path, permission) => {
    expect(
      new Reflector().get(
        AccessPolicy,
        AdminCatalogController.prototype[handler],
      ),
    ).toEqual({
      kind: 'permission',
      intent: AuthenticationIntent.STAFF_PROTECTED,
      code: permission,
      scopes: [PermissionScope.ALL],
      challengeWhenMissing: true,
    });
    const route = () => request(app.getHttpServer())[verb]('/v1/admin/' + path);
    await route().expect(401);
    for (const headers of [
      { Authorization: 'Bearer legacy-admin' },
      { Cookie: '__Host-staff_session=unknown' },
      { Cookie: '__Host-staff_flow=unknown' },
    ] as Record<string, string>[]) {
      await route()
        .set(headers)
        .set('X-Role', 'ADMIN')
        .set('X-MFA-Verified', 'true')
        .expect(403);
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
    for (const scope of [null, PermissionScope.OWN]) {
      getPermissionScope.mockResolvedValueOnce(scope);
      await route().set('Cookie', cookie).expect(403);
      expect(getPermissionScope).toHaveBeenLastCalledWith(
        account.roleId,
        permission,
      );
    }
  },
);

it('denies controlled Staff sessions for a non-Admin role or an inactive account', async () => {
  for (const invalid of [
    { ...account, role: { ...account.role, code: RoleCode.INVENTORY } },
    { ...account, status: UserStatus.SUSPENDED },
  ]) {
    const invalidCookie = staff.attach(randomUUID(), invalid, identity);
    await request(app.getHttpServer())
      .get('/v1/admin/services')
      .set('Cookie', invalidCookie)
      .expect(403);
  }
});

it('preserves package patch validation and passes trusted server request correlation', async () => {
  const patch = () =>
    request(app.getHttpServer())
      .patch('/v1/admin/packages/1')
      .set('Cookie', cookie);
  for (const body of [
    { isActive: false },
    { isActive: null, reason: 'Edit' },
    { serviceId: 2, isActive: false, reason: 'Edit' },
    { reason: 'No editable fields' },
    { nameEn: 'Package', reason: 'Edit', requestId: 'client-body-value' },
  ])
    await patch().send(body).expect(400);

  const callerId = randomUUID();
  const response = await patch()
    .set('X-Request-Id', callerId)
    .send({ isActive: false, reason: ' Retire ' })
    .expect(200, { id: 1 });
  const serverId = response.headers['x-request-id'];
  expect(serverId).toMatch(/^[a-f0-9-]{36}$/);
  expect(serverId).not.toBe(callerId);
  expect(updatePackage).toHaveBeenCalledExactlyOnceWith(
    1,
    { isActive: false, reason: 'Retire' },
    {
      authentication,
      request: expect.objectContaining({ id: serverId }),
    },
  );
  expect(
    AuditCorrelation.is(updatePackage.mock.calls[0][2].request, 'request'),
  ).toBe(true);
});

describe('Catalog transaction authority', () => {
  const getOne = vi.fn();
  const query = {
    select: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    getOne,
  };
  const manager = {
    getRepository: vi.fn(() => ({ createQueryBuilder: () => query })),
  } as unknown as EntityManager;
  const lockPermissionScope = vi.fn();
  const assertCurrent = vi.fn();
  const access = new CatalogAccessService(
    { lockPermissionScope } as unknown as RolesService,
    {
      assertCurrent,
      readCurrent: vi.fn(),
    } as unknown as StaffSessionRevalidator,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    getOne.mockResolvedValue(account);
    lockPermissionScope.mockResolvedValue(PermissionScope.ALL);
  });

  it('checks the current account and exact persisted grant before revalidating on the same manager', async () => {
    await expect(
      access.requireCurrentAdmin(
        manager,
        authentication,
        'catalog.services.update',
      ),
    ).resolves.toBe(account.id);
    expect(query.where).toHaveBeenCalledWith(
      expect.stringContaining('actor.auth0Id'),
      {
        id: account.id,
        roleId: account.roleId,
        auth0Id: account.auth0Id,
      },
    );
    expect(query.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('actor_role.code'),
      {
        status: UserStatus.ACTIVE,
        role: RoleCode.ADMIN,
      },
    );
    expect(query.setLock).toHaveBeenCalledWith('pessimistic_read', undefined, [
      'actor',
      'actor_role',
    ]);
    expect(getOne).toHaveBeenCalledBefore(lockPermissionScope);
    expect(lockPermissionScope).toHaveBeenCalledExactlyOnceWith(
      manager,
      account.roleId,
      'catalog.services.update',
    );
    expect(lockPermissionScope).toHaveBeenCalledBefore(assertCurrent);
    expect(assertCurrent).toHaveBeenCalledExactlyOnceWith(
      manager,
      authentication,
    );
  });

  it.each([null, PermissionScope.OWN])(
    'rejects a missing or downgraded grant (%s)',
    async (scope) => {
      lockPermissionScope.mockResolvedValueOnce(scope);
      await expect(
        access.requireCurrentAdmin(
          manager,
          authentication,
          'catalog.components.update',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(assertCurrent).not.toHaveBeenCalled();
    },
  );

  it('rejects a stale account and propagates the fail-closed production session revalidator', async () => {
    getOne.mockResolvedValueOnce(null);
    await expect(
      access.requireCurrentAdmin(
        manager,
        authentication,
        'catalog.packages.update',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(lockPermissionScope).not.toHaveBeenCalled();
    const production = new CatalogAccessService(
      { lockPermissionScope } as unknown as RolesService,
      new StaffSessionRevalidator(),
    );
    await expect(
      production.requireCurrentAdmin(
        manager,
        authentication,
        'catalog.packages.update',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
