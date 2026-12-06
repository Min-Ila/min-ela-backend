import 'reflect-metadata';
import type { Server } from 'node:http';
import { MODULE_METADATA } from '@nestjs/common/constants.js';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import request from 'supertest';
import { DataSource, QueryResult } from 'typeorm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AccessGuard } from '../../../project/src/auth/access.guard.js';
import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../../project/src/auth/access-policy.js';
import { AccountAccessService } from '../../../project/src/auth/account-access.service.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import { HttpRateLimiter } from '../../../project/src/auth/http-rate-limiter.js';
import { JwtAuthGuard } from '../../../project/src/auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../../project/src/auth/jwt-identity.interface.js';
import type { JwtVerificationService } from '../../../project/src/auth/jwt-verification.service.js';
import { configureApp } from '../../../project/src/config/configure-app.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { AdminCustomerDirectoryService } from '../../../project/src/customer/admin-customer-directory.service.js';
import { AdminCustomerDisclosureService } from '../../../project/src/customer/admin-customer-disclosure.service.js';
import { AdminCustomersController } from '../../../project/src/customer/admin-customers.controller.js';
import { CustomerModule } from '../../../project/src/customer/customer.module.js';
import { DirectoryQuery } from '../../../project/src/customer/dto/admin-customer.dto.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import type { UsersService } from '../../../project/src/users/users.service.js';
import { httpTestConfig } from '../../support/http.js';

const directoryPath = '/v1/admin/customers';
const userId = '10000000-0000-4000-8000-000000000001';
const createdAt = new Date('2026-01-02T15:04:05+03:00');
const customerView = {
  id: userId,
  firstName: 'ليلى',
  lastName: 'أحمد',
  status: UserStatus.SUSPENDED,
  createdAt: '2026-01-02T12:04:05.000Z',
  providerOperation: 'NONE',
};
const purpose = { purpose: 'CUSTOMER_SUPPORT' } as const;
const disclosureOperations = [
  {
    path: 'contact-search',
    handler: 'searchCustomerContact',
    permission: 'customers.contacts.search',
    body: { ...purpose, kind: 'EMAIL', value: 'fixture@example.test' },
    view: { items: [] },
  },
  {
    path: `${userId}/contact-reveal`,
    handler: 'revealCustomerContact',
    permission: 'customers.contacts.reveal',
    body: purpose,
    view: { id: userId, email: 'fixture@example.test', phone: '+963940000001' },
  },
  {
    path: `${userId}/addresses/read`,
    handler: 'readCustomerAddresses',
    permission: 'customers.addresses.read',
    body: purpose,
    view: { items: [], total: 0, page: 1, limit: 20, totalPages: 0 },
  },
] as const;

describe('Admin Customer route and request policy', () => {
  let app: NestExpressApplication<Server>;
  const listCustomers = vi.fn();
  const getCustomer = vi.fn();
  const disclosure = {
    searchCustomerContact: vi.fn(),
    revealCustomerContact: vi.fn(),
    readCustomerAddresses: vi.fn(),
  };
  const findByAuth0Id = vi.fn();
  const getPermissionScope = vi.fn();
  const identities: Record<string, JwtIdentity> = {
    customer: {
      auth0Id: 'auth0|customer',
      clientId: 'customer-app',
      connection: 'customer-connection',
      issuedAt: 1,
      expiresAt: 2,
      tokenBinding: 'customer',
    },
    admin: {
      auth0Id: 'auth0|legacy-admin',
      clientId: 'staff-app',
      connection: 'staff-connection',
      issuedAt: 1,
      expiresAt: 2,
      tokenBinding: 'admin',
    },
  };
  const verifyAccessToken = vi.fn(async (token: string) => identities[token]);
  const accounts = new AccountAccessService(
    new JwtAuthGuard({
      verifyAccessToken,
    } as unknown as JwtVerificationService),
    { findByAuth0Id } as unknown as UsersService,
    new ConfigService<Environment, true>(),
  );
  const verifyIdentity = vi.fn(accounts.verifyIdentity.bind(accounts));
  const admitAccount = vi.fn<
    (
      ...args: Parameters<AccountAccessService['admitAccount']>
    ) => Promise<AuthenticationContext | null>
  >(accounts.admitAccount.bind(accounts));

  function staffAccount(role = RoleCode.ADMIN, status = UserStatus.ACTIVE) {
    return Object.assign(new UserEntity(), {
      id: '10000000-0000-4000-8000-000000000002',
      roleId: 42,
      role: { id: 42, code: role },
      status,
    });
  }

  function admitForTest(account = staffAccount()) {
    verifyIdentity.mockResolvedValue({
      kind: 'bearer-identity',
      identity: identities.admin,
    });
    admitAccount.mockResolvedValue({
      kind: 'staff-session',
      sessionId: 'test-only-session',
      account,
    });
  }

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminCustomersController],
      providers: [
        httpTestConfig,
        Reflector,
        { provide: APP_GUARD, useClass: AccessGuard },
        {
          provide: AccountAccessService,
          useValue: { verifyIdentity, admitAccount },
        },
        { provide: HttpRateLimiter, useValue: {} },
        { provide: RolesService, useValue: { getPermissionScope } },
        {
          provide: AdminCustomerDirectoryService,
          useValue: { listCustomers, getCustomer },
        },
        { provide: AdminCustomerDisclosureService, useValue: disclosure },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication<Server>>({
      logger: false,
    });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => app?.close());

  beforeEach(() => {
    for (const mock of [
      listCustomers,
      getCustomer,
      findByAuth0Id,
      getPermissionScope,
      verifyAccessToken,
      verifyIdentity,
      admitAccount,
    ]) {
      mock.mockReset();
    }
    listCustomers.mockImplementation(({ page, limit }: DirectoryQuery) => ({
      items: [customerView],
      total: 1,
      page,
      limit,
      totalPages: 1,
    }));
    getCustomer.mockResolvedValue(customerView);
    getPermissionScope.mockResolvedValue(PermissionScope.ALL);
    for (const { handler, view } of disclosureOperations) {
      disclosure[handler].mockReset().mockResolvedValue(view);
    }
  });

  it('mounts the Customer-owned controller and declares the exact handler-level intent and scope', () => {
    const controllers = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      CustomerModule,
    );
    expect(controllers).toContain(AdminCustomersController);
    const reflector = new Reflector();
    for (const handler of [
      AdminCustomersController.prototype.listCustomers,
      AdminCustomersController.prototype.getCustomer,
    ]) {
      expect(reflector.get(AccessPolicy, handler)).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.STAFF_PROTECTED,
        code: 'users.read',
        scopes: [PermissionScope.ALL],
      });
    }
  });

  it('accepts omitted fields and returns defaults with no-store', async () => {
    admitForTest();
    const response = await http()
      .get(directoryPath)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(response.body).toEqual({
      items: [customerView],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });
    expect(listCustomers).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ page: 1, limit: 20 }),
    );
  });

  it.each([
    [1, 1],
    [1000, 100],
  ])('accepts page %i with limit %i', async (page, limit) => {
    admitForTest();
    await http()
      .get(directoryPath)
      .query({
        page,
        limit,
        id: userId,
        name: '  ليلى أحمد  ',
        status: UserStatus.SUSPENDED,
      })
      .expect(200);
    expect(listCustomers).toHaveBeenCalledExactlyOnceWith({
      page,
      limit,
      id: userId,
      name: 'ليلى أحمد',
      status: UserStatus.SUSPENDED,
    });
  });

  it.each([
    ['page', '0'],
    ['page', '1001'],
    ['page', '-1'],
    ['page', '1.0'],
    ['page', '1e2'],
    ['page', '0x10'],
    ['page', '+1'],
    ['page', ' 1'],
    ['page', '1\n'],
    ['page', ''],
    ['page', '9999999999999999999999'],
    ['limit', '0'],
    ['limit', '101'],
    ['limit', '1.5'],
    ['limit', '1e1'],
    ['limit', 'null'],
    ['id', 'bad-uuid'],
    ['status', 'PENDING'],
    ['status', 'active'],
    ['name', ' '],
    ['name', 'a'],
    ['name', 'a'.repeat(101)],
    ['name', 'ab\u0000cd'],
    ['role', 'ADMIN'],
    ['email', 'fixture@example.test'],
    ['phone', '+963940000001'],
    ['warehouseId', userId],
    ['sort', 'name'],
    ['cursor', 'next'],
  ])('rejects invalid or unsupported %s=%j', async (field, value) => {
    admitForTest();
    const response = await http()
      .get(directoryPath)
      .query({ [field]: value })
      .expect(400);
    expect(response.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: expect.arrayContaining([expect.objectContaining({ field })]),
      },
    });
    expect(listCustomers).not.toHaveBeenCalled();
  });

  it('accepts a 100-character trimmed Unicode name and rejects repeated pagination', async () => {
    admitForTest();
    await http()
      .get(directoryPath)
      .query({ name: ` ${'ش'.repeat(100)} ` })
      .expect(200);
    expect(listCustomers).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'ش'.repeat(100) }),
    );
    await http().get(`${directoryPath}?limit=1&limit=2`).expect(400);
    expect(listCustomers).toHaveBeenCalledTimes(1);
  });

  it.each(['id', 'name', 'status', 'page', 'limit'])(
    'rejects explicit null for %s when passed to DTO validation',
    async (field) => {
      const omitted = plainToInstance(DirectoryQuery, {});
      const explicitNull = plainToInstance(DirectoryQuery, { [field]: null });
      expect(await validate(omitted)).toEqual([]);
      expect(await validate(explicitNull)).toEqual([
        expect.objectContaining({ property: field }),
      ]);
    },
  );

  it('validates the detail UUID and returns only the safe JSON fields', async () => {
    admitForTest();
    const invalid = await http().get(`${directoryPath}/not-a-uuid`).expect(400);
    expect(invalid.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: expect.arrayContaining([
        expect.objectContaining({ field: 'userId' }),
      ]),
    });
    expect(getCustomer).not.toHaveBeenCalled();
    const detail = await http()
      .get(`${directoryPath}/${userId}`)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(getCustomer).toHaveBeenCalledExactlyOnceWith(userId);
    expect(detail.body).toEqual(customerView);
  });

  it.each([
    ['anonymous', {}],
    ['Customer bearer', { Authorization: 'Bearer customer' }],
    ['legacy Admin bearer', { Authorization: 'Bearer admin' }],
    [
      'unsupported Staff session',
      { Cookie: '__Host-staff_session=unavailable' },
    ],
    ['onboarding flow', { Cookie: '__Host-staff_flow=onboarding' }],
    ['MFA flow', { Cookie: '__Host-staff_flow=mfa' }],
    ['recovery flow', { Cookie: '__Host-staff_flow=recovery' }],
  ] satisfies [string, Record<string, string>][])(
    'denies %s before identity verification, grant checks, validation, or target lookup',
    async (_context, headers) => {
      for (const path of [
        directoryPath,
        `${directoryPath}/${userId}`,
        `${directoryPath}/invalid-id`,
      ]) {
        const denied = await http()
          .get(path)
          .set(headers)
          .set('x-role', 'ADMIN')
          .set('x-mfa-verified', 'true')
          .send({
            role: 'ADMIN',
            permissions: ['users.read'],
            scope: 'ALL',
            mfaVerified: true,
          })
          .expect('Cache-Control', 'no-store')
          .expect(Object.keys(headers).length ? 403 : 401);
        expect(denied.body.error).toEqual({
          code: Object.keys(headers).length ? 'FORBIDDEN' : 'AUTH_REQUIRED',
          message: Object.keys(headers).length
            ? 'Access denied'
            : 'Authentication is required',
          details: [],
        });
      }
      expect(verifyIdentity).toHaveBeenCalledWith(
        expect.anything(),
        AuthenticationIntent.STAFF_PROTECTED,
      );
      expect(verifyAccessToken).not.toHaveBeenCalled();
      expect(admitAccount).not.toHaveBeenCalled();
      expect(findByAuth0Id).not.toHaveBeenCalled();
      expect(getPermissionScope).not.toHaveBeenCalled();
      expect(listCustomers).not.toHaveBeenCalled();
      expect(getCustomer).not.toHaveBeenCalled();
    },
  );

  it.each([null, PermissionScope.OWN, PermissionScope.WAREHOUSE])(
    'denies an admitted Admin whose persisted users.read scope is %s',
    async (scope) => {
      admitForTest();
      getPermissionScope.mockResolvedValue(scope);
      await http().get(`${directoryPath}/${userId}`).expect(403);
      expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
        42,
        'users.read',
      );
      expect(getCustomer).not.toHaveBeenCalled();
    },
  );

  it.each([RoleCode.OPERATIONS, RoleCode.CUSTOMER])(
    'denies a %s context even if a fixture grants users.read ALL',
    async (role) => {
      admitForTest(staffAccount(role));
      await http().get(directoryPath).expect(403);
      expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
        42,
        'users.read',
      );
      expect(listCustomers).not.toHaveBeenCalled();
    },
  );

  it('never substitutes a sensitive contact permission for users.read', async () => {
    admitForTest();
    getPermissionScope.mockImplementation(async (_roleId, code) =>
      code === 'customers.contacts.search' ? PermissionScope.ALL : null,
    );
    await http().get(directoryPath).expect(403);
    expect(getPermissionScope).toHaveBeenCalledExactlyOnceWith(
      42,
      'users.read',
    );
    expect(listCustomers).not.toHaveBeenCalled();
  });

  it('rejects local bearer, inactive Staff, and inconsistent role contexts even with the Admin grant', async () => {
    admitForTest(staffAccount(RoleCode.ADMIN, UserStatus.SUSPENDED));
    await http().get(directoryPath).expect(403);
    const inconsistent = staffAccount();
    inconsistent.roleId += 1;
    admitForTest(inconsistent);
    await http().get(directoryPath).expect(403);
    admitAccount.mockResolvedValue({
      kind: 'local-account',
      account: staffAccount(),
      identity: identities.admin,
    });
    await http().get(directoryPath).expect(403);
    expect(listCustomers).not.toHaveBeenCalled();
  });

  it.each(disclosureOperations)(
    '$handler requires exactly $permission ALL',
    async ({ path, handler, permission, body, view }) => {
      expect(
        new Reflector().get(
          AccessPolicy,
          AdminCustomersController.prototype[handler],
        ),
      ).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.STAFF_PROTECTED,
        code: permission,
        scopes: [PermissionScope.ALL],
      });
      admitForTest();
      for (const scope of [
        PermissionScope.ALL,
        PermissionScope.OWN,
        PermissionScope.TEAM,
        null,
      ]) {
        getPermissionScope.mockImplementation(async (_id, requested) =>
          requested === permission ? scope : PermissionScope.ALL,
        );
        const response = await http()
          .post(`${directoryPath}/${path}`)
          .send(body)
          .expect('Cache-Control', 'no-store')
          .expect(scope === PermissionScope.ALL ? 200 : 403);
        if (scope === PermissionScope.ALL) expect(response.body).toEqual(view);
      }
      expect(getPermissionScope.mock.calls).toEqual(
        Array(4).fill([42, permission]),
      );
      expect(disclosure[handler]).toHaveBeenCalledTimes(1);
    },
  );

  it.each(disclosureOperations)(
    '$handler denies unsupported credentials and actor contexts before disclosure',
    async ({ path, handler, body }) => {
      for (const headers of [
        { Authorization: 'Bearer customer' },
        { Authorization: 'Bearer admin' },
        { Cookie: '__Host-staff_session=unsupported' },
        { Cookie: '__Host-staff_flow=onboarding' },
        { Cookie: '__Host-staff_flow=mfa' },
        { Cookie: '__Host-staff_flow=recovery' },
      ] satisfies Record<string, string>[]) {
        await http()
          .post(`${directoryPath}/${path}`)
          .set(headers)
          .set('x-role', 'ADMIN')
          .set('x-mfa-verified', 'true')
          .send(body)
          .expect(403);
      }
      expect(getPermissionScope).not.toHaveBeenCalled();
      for (const account of [
        staffAccount(RoleCode.OPERATIONS),
        staffAccount(RoleCode.ADMIN, UserStatus.SUSPENDED),
      ]) {
        admitForTest(account);
        await http().post(`${directoryPath}/${path}`).send(body).expect(403);
      }
      expect(disclosure[handler]).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['EMAIL', '  FIXTURE@Example.Test ', 'fixture@example.test'],
    ['PHONE', ' ٠٩٤٠ ٠٠٠-٠٠١ ', '+963940000001'],
  ])(
    'normalizes a full %s and uses server request correlation',
    async (kind, value, normalized) => {
      admitForTest();
      const response = await http()
        .post(`${directoryPath}/contact-search`)
        .set('X-Request-Id', 'supplied-id')
        .send({ ...purpose, kind, value })
        .expect(200);
      expect(response.headers['x-request-id']).not.toBe('supplied-id');
      expect(disclosure.searchCustomerContact).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 'staff-session' }),
        expect.objectContaining({ id: response.headers['x-request-id'] }),
        { ...purpose, kind, value: normalized },
      );
    },
  );

  it.each([
    ['invalid kind', { kind: 'email' }],
    ['invalid purpose', { purpose: 'UNAPPROVED' }],
    ['partial email', { value: 'private-value' }],
    ['malformed phone', { kind: 'PHONE', value: '+963%private' }],
    ['partial phone', { kind: 'PHONE', value: '0940' }],
    ['blank text', { value: '  ' }],
    ['missing value', { value: undefined }],
    ['null value', { value: null }],
    ['null kind', { kind: null }],
    ['null purpose', { purpose: null }],
    ['missing kind', { kind: undefined }],
    ['missing purpose', { purpose: undefined }],
    ['array of values', { value: ['fixture@example.test'] }],
    ['second contact type', { phone: '+963940000001' }],
    ['unknown private key', { 'private@example.test': 'private-value' }],
    ['long email', { value: `${' '.repeat(254)}fixture@example.test` }],
    ['long phone', { kind: 'PHONE', value: `${' '.repeat(40)}0940000001` }],
  ])('rejects %s without echoing request data', async (_name, invalid) => {
    admitForTest();
    const response = await http()
      .post(`${directoryPath}/contact-search`)
      .send({ ...disclosureOperations[0].body, ...invalid })
      .expect('Cache-Control', 'no-store')
      .expect(400);
    expect(response.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: [],
      },
    });
    expect(disclosure.searchCustomerContact).not.toHaveBeenCalled();
  });

  it('rejects search values in the query string without echoing them', async () => {
    admitForTest();
    const response = await http()
      .post(`${directoryPath}/contact-search`)
      .query({ email: 'private@example.test' })
      .send(disclosureOperations[0].body)
      .expect(400);
    expect(response.body.error.details).toEqual([]);
    expect(response.text).not.toContain('private@example.test');
    expect(disclosure.searchCustomerContact).not.toHaveBeenCalled();
  });

  it.each([
    ['missing purpose', {}],
    ['unsupported field', { ...purpose, 'private@example.test': true }],
    ['negative page', { ...purpose, page: -1 }],
    ['excessive page', { ...purpose, page: 1001 }],
    ['zero limit', { ...purpose, limit: 0 }],
    ['excessive limit', { ...purpose, limit: 101 }],
    ['fractional limit', { ...purpose, limit: 1.5 }],
    ['null page', { ...purpose, page: null }],
    ['string page', { ...purpose, page: '1' }],
  ])('rejects address input with %s', async (_name, body) => {
    admitForTest();
    await http()
      .post(`${directoryPath}/${userId}/addresses/read`)
      .send(body)
      .expect(400);
    expect(disclosure.readCustomerAddresses).not.toHaveBeenCalled();
  });

  it('defaults address pagination and accepts the numeric upper bounds', async () => {
    admitForTest();
    for (const input of [purpose, { ...purpose, page: 1000, limit: 100 }]) {
      await http()
        .post(`${directoryPath}/${userId}/addresses/read`)
        .send(input)
        .expect(200);
    }
    expect(
      disclosure.readCustomerAddresses.mock.calls.map((args) => args[3]),
    ).toEqual([
      { ...purpose, page: 1, limit: 20 },
      { ...purpose, page: 1000, limit: 100 },
    ]);
  });

  it('rejects noncanonical UUIDs and a contact reveal with private extra fields', async () => {
    admitForTest();
    for (const operation of ['contact-reveal', 'addresses/read']) {
      await http()
        .post(`${directoryPath}/${userId.replaceAll('-', '')}/${operation}`)
        .send(purpose)
        .expect(400);
    }
    await http()
      .post(`${directoryPath}/${userId}/contact-reveal`)
      .send({ ...purpose, email: 'fixture@example.test' })
      .expect(400);
    expect(disclosure.revealCustomerContact).not.toHaveBeenCalled();
    expect(disclosure.readCustomerAddresses).not.toHaveBeenCalled();
  });

  it.each(['Audit insert', 'transaction commit'])(
    'sanitizes a disclosure failure during %s',
    async (stage) => {
      admitForTest();
      disclosure.revealCustomerContact.mockRejectedValueOnce(
        new Error(`${stage} failed for fixture@example.test`),
      );
      const response = await http()
        .post(`${directoryPath}/${userId}/contact-reveal`)
        .send(purpose)
        .expect('Cache-Control', 'no-store')
        .expect(500);
      expect(response.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
          details: [],
        },
      });
    },
  );
});

// Build Postgres SQL and hydrate fixture rows with TypeORM without opening a connection.
class OfflineDataSource extends DataSource {
  loadMetadata(): Promise<void> {
    return this.buildMetadatas();
  }
}

describe('Admin Customer directory SQL and projection', () => {
  const db = new OfflineDataSource({
    type: 'postgres',
    entities: [UserEntity, RoleEntity],
  });
  const directory = new AdminCustomerDirectoryService(
    db.getRepository(UserEntity),
  );
  const result = (records: object[]) =>
    Object.assign(new QueryResult(), { records });
  const row = {
    customer_id: userId,
    customer_first_name: customerView.firstName,
    customer_last_name: customerView.lastName,
    customer_created_at: createdAt,
    customer_status: customerView.status,
    provider_work: customerView.providerOperation,
    customer_email: 'private@example.test',
    customer_phone: '+963940000001',
    customer_auth0_id: 'private-subject',
  };
  const rolePredicate = /"role"\."code" = \$1/;
  const runner = db.createQueryRunner();
  const query = vi.spyOn(runner, 'query');
  vi.spyOn(runner, 'release').mockResolvedValue();
  vi.spyOn(db, 'createQueryRunner').mockReturnValue(runner);

  beforeAll(async () => db.loadMetadata());

  beforeEach(() => {
    query.mockReset();
    query
      .mockResolvedValueOnce(result([row]))
      .mockResolvedValueOnce(result([{ cnt: '1' }]));
  });

  it('selects safe columns, applies the Customer predicate to items and total, and orders stably', async () => {
    const page = await directory.listCustomers(new DirectoryQuery());
    expect(page).toEqual({
      items: [customerView],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });
    const [[itemSql, itemParameters], [countSql, countParameters]] =
      query.mock.calls;
    expect(itemSql).toMatch(
      /INNER JOIN "roles" "role" ON "role"\."id"="customer"\."role_id"/,
    );
    expect(itemSql).toMatch(rolePredicate);
    expect(itemSql).toMatch(
      /ORDER BY "customer_created_at" DESC, "customer_id" DESC LIMIT 20 OFFSET 0$/,
    );
    const selectedColumns = itemSql
      .split(' FROM ')[0]
      .match(/"customer"\."[a-z_]+"/g);
    expect(selectedColumns).toEqual([
      '"customer"."id"',
      '"customer"."first_name"',
      '"customer"."last_name"',
      '"customer"."status"',
      '"customer"."created_at"',
    ]);
    expect(countSql).toMatch(rolePredicate);
    expect(countSql).not.toMatch(/ORDER BY|LIMIT|OFFSET/);
    expect(itemParameters).toEqual([RoleCode.CUSTOMER]);
    expect(countParameters).toEqual(itemParameters);
  });

  it('ANDs exact id and status with a parameterized literal search over first, last and joined names', async () => {
    const name = "أحمد %_!\\ O'Neil";
    await directory.listCustomers({
      page: 3,
      limit: 10,
      id: userId,
      name,
      status: UserStatus.SUSPENDED,
    });
    const [[itemSql, itemParameters], [countSql, countParameters]] =
      query.mock.calls;
    expect(itemSql).toMatch(/LIMIT 10 OFFSET 20$/);
    for (const sql of [itemSql, countSql]) {
      expect(sql).toMatch(rolePredicate);
      expect(sql).toMatch(
        /AND "customer"\."id" = \$2 AND "customer"\."status" = \$3 AND \(/,
      );
      expect(sql).toContain(`"customer"."first_name" ILIKE $4 ESCAPE '!'`);
      expect(sql).toContain(`"customer"."last_name" ILIKE $4 ESCAPE '!'`);
      expect(sql).toContain(
        `("customer"."first_name" || ' ' || "customer"."last_name") ILIKE $4 ESCAPE '!'`,
      );
      expect(sql).not.toContain(name);
    }
    expect(itemParameters).toEqual([
      RoleCode.CUSTOMER,
      userId,
      UserStatus.SUSPENDED,
      "%أحمد !%!_!!\\ O'Neil%",
    ]);
    expect(countParameters).toEqual(itemParameters);
  });

  it.each([
    [1, '0', 0],
    [1000, '27', 2],
  ])(
    'preserves count metadata on empty page %i',
    async (page, count, totalPages) => {
      query.mockReset();
      query
        .mockResolvedValueOnce(result([]))
        .mockResolvedValueOnce(result([{ cnt: count }]));
      await expect(
        directory.listCustomers({ page, limit: 20 }),
      ).resolves.toEqual({
        items: [],
        total: Number(count),
        page,
        limit: 20,
        totalPages,
      });
    },
  );

  it('looks up the requested UUID inside the Customer predicate', async () => {
    await expect(directory.getCustomer(userId)).resolves.toEqual(customerView);
    expect(query).toHaveBeenCalledTimes(1);
    const [[sql, parameters]] = query.mock.calls;
    expect(sql).toMatch(rolePredicate);
    expect(sql).toMatch(/AND "customer"\."id" = \$2/);
    expect(parameters).toEqual([RoleCode.CUSTOMER, userId]);
  });

  it.each([
    ['absent account', '10000000-0000-4000-8000-000000000010'],
    ['Staff account', '10000000-0000-4000-8000-000000000011'],
    ['Admin account', '10000000-0000-4000-8000-000000000012'],
  ])(
    'emits the same 404 for an %s outside the Customer query',
    async (_name, id) => {
      query.mockReset();
      query.mockResolvedValueOnce(result([]));
      await expect(directory.getCustomer(id)).rejects.toMatchObject({
        status: 404,
        message: 'Not Found',
      });
      expect(query).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(rolePredicate),
        [RoleCode.CUSTOMER, id],
        true,
      );
    },
  );
});
