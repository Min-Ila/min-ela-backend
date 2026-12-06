import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { DataSource, EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../project/src/audit/audit.service.js';
import {
  AuthenticationIntent,
  type ProtectedAuthenticationIntent,
} from '../../project/src/auth/access-policy.js';
import { AccountAccessService } from '../../project/src/auth/account-access.service.js';
import type {
  AuthRequest,
  AuthenticationContext,
  BearerIdentityContext,
} from '../../project/src/auth/auth-request.interface.js';
import { JwtAuthGuard } from '../../project/src/auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../project/src/auth/jwt-identity.interface.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import { StaffSessionRevalidator } from '../../project/src/auth/staff-session-revalidator.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import type { Environment } from '../../project/src/config/env.validation.js';
import { AdminCustomerDirectoryService } from '../../project/src/customer/admin-customer-directory.service.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { RolesService } from '../../project/src/roles/roles.service.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UsersService } from '../../project/src/users/users.service.js';
import {
  directoryFixtures as fixture,
  prepareAdminCustomerDatabase,
  seedAdminCustomerAddresses,
} from '../support/admin-customer-fixtures.js';

const path = '/v1/admin/customers';
const absentId = '10000000-0000-4000-8000-000000000099';
const purpose = { purpose: 'CUSTOMER_SUPPORT' } as const;

const identity = (
  actor: { auth0Id: string },
  app: 'customer' | 'staff',
): JwtIdentity => ({
  auth0Id: actor.auth0Id,
  clientId: `${app}-app`,
  connection: `${app}-connection`,
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: randomUUID(),
});

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Admin Customers (PostgreSQL HTTP E2E)',
  () => {
    let app: NestExpressApplication<Server>;
    let db: DataSource;
    let admin: UserEntity;
    let addresses: Awaited<ReturnType<typeof seedAdminCustomerAddresses>>;
    const testSessionId = randomUUID();
    const testSession = `__Host-staff_session=${testSessionId}`;
    const adminIdentity = identity(fixture.admin, 'staff');
    const adminBearer: BearerIdentityContext = {
      kind: 'bearer-identity',
      identity: adminIdentity,
    };
    const verifyAccessToken = vi.fn(async (token: string) => {
      if (token === 'customer') return identity(fixture.active, 'customer');
      if (token === 'other-customer')
        return identity(fixture.similar, 'customer');
      if (token === 'legacy-admin') return adminIdentity;
      throw new Error('Unknown fixture token');
    });
    const assertCurrent = vi.fn(
      async (
        manager: EntityManager,
        session: Extract<AuthenticationContext, { kind: 'staff-session' }>,
      ) => {
        expect(manager.queryRunner?.isTransactionActive).toBe(true);
        expect(session.sessionId).toBe(testSessionId);
        expect(session.account.id).toBe(fixture.admin.id);
      },
    );
    const http = () => request(app.getHttpServer());
    const disclose = (route: string, input: object = purpose) =>
      http().post(`${path}/${route}`).set('Cookie', testSession).send(input);
    const searchRoute = 'contact-search';
    const revealRoute = `${fixture.active.id}/contact-reveal`;
    const addressRoute = `${fixture.active.id}/addresses/read`;
    const searchBody = {
      ...purpose,
      kind: 'EMAIL',
      value: fixture.active.email,
    };
    const logs = () => db.getRepository(AuditLogEntity);

    async function grantKey(code: string) {
      const permission = await db
        .getRepository(PermissionEntity)
        .findOneByOrFail({ code });
      return { roleId: admin.roleId, permissionId: permission.id };
    }

    beforeAll(async () => {
      db = await prepareAdminCustomerDatabase(
        'min_ela_admin_customer_http_test',
      );
      addresses = await seedAdminCustomerAddresses(db);
      admin = await db.getRepository(UserEntity).findOneOrFail({
        where: { id: fixture.admin.id },
        relations: { role: true },
      });
      const environment = {
        NODE_ENV: 'test',
        DB_HOST: '127.0.0.1',
        DB_PORT: String(process.env.POSTGRES_TEST_PORT),
        DB_USERNAME: 'min_ela_test',
        DB_PASSWORD: 'unused-by-overridden-data-source',
        DB_DATABASE: 'min_ela_admin_customer_http_test',
        REDIS_URL: 'redis://127.0.0.1:6379/15',
        AUTH0_DOMAIN: 'fixture.example',
        AUTH0_AUDIENCE: 'https://api.fixture.example',
        AUTH0_ALLOWED_CLIENT_IDS: 'customer-app,staff-app',
        AUTH0_CUSTOMER_CLIENT_IDS: 'customer-app',
        AUTH0_CUSTOMER_CONNECTIONS: 'customer-connection',
        AUTH0_STAFF_CLIENT_IDS: 'staff-app',
        AUTH0_STAFF_CONNECTIONS: 'staff-connection',
        AUTH0_ACCESS_CLAIM_NAMESPACE: 'https://fixture.example/claims',
        AUTH0_MANAGEMENT_CLIENT_ID: 'fixture-management',
        AUTH0_MANAGEMENT_CLIENT_SECRET: 'fixture',
        AUTH0_MANAGEMENT_AUDIENCE: 'https://fixture.example/api/v2/',
        OTP_HMAC_SECRET: '1'.repeat(64),
        MSGPLUS_API_KEY: 'fixture',
        MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
        MSGPLUS_SENDER_NAME: 'fixture',
        MSGPLUS_TEMPLATE_ID: '3',
        SWAGGER_ENABLED: 'false',
      };
      for (const [key, value] of Object.entries(environment))
        vi.stubEnv(key, value);

      const { AppModule } = await import('../../project/src/app.module.js');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(getDataSourceToken())
        .useValue(db)
        .overrideProvider(RedisService)
        .useValue({})
        .overrideProvider(JwtVerificationService)
        .useValue({ verifyAccessToken })
        .overrideProvider(StaffSessionRevalidator)
        .useValue({ assertCurrent })
        .overrideProvider(AccountAccessService)
        .useFactory({
          inject: [JwtVerificationService, UsersService, ConfigService],
          factory: (
            jwt: JwtVerificationService,
            users: UsersService,
            config: ConfigService<Environment, true>,
          ) => {
            const production = new AccountAccessService(
              new JwtAuthGuard(jwt),
              users,
              config,
            );
            return {
              async verifyIdentity(
                context: ExecutionContext,
                intent: AuthenticationIntent,
              ) {
                const { headers } = context
                  .switchToHttp()
                  .getRequest<AuthRequest>();
                if (
                  intent === AuthenticationIntent.STAFF_PROTECTED &&
                  headers.authorization === undefined &&
                  headers.cookie === testSession
                ) {
                  return adminBearer;
                }
                return production.verifyIdentity(context, intent);
              },
              async admitAccount(
                verified: BearerIdentityContext,
                intent: ProtectedAuthenticationIntent,
              ): Promise<AuthenticationContext | null> {
                if (
                  verified === adminBearer &&
                  intent === AuthenticationIntent.STAFF_PROTECTED
                ) {
                  // Only this fixture establishes Staff admission. The global guard
                  // still resolves the exact persisted grant through RolesService.
                  return {
                    kind: 'staff-session',
                    sessionId: testSessionId,
                    account: admin,
                  };
                }
                return production.admitAccount(verified, intent);
              },
            };
          },
        })
        .compile();
      app = module.createNestApplication<NestExpressApplication<Server>>({
        logger: false,
      });
      configureApp(app);
      await app.init();
    }, 20_000);

    afterAll(async () => {
      try {
        await app?.close();
        if (db?.isInitialized) await db.destroy();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('uses default Staff denial for Customer, legacy Admin and Staff workflow credentials', async () => {
      const directory = app.get(AdminCustomerDirectoryService);
      const list = vi.spyOn(directory, 'listCustomers');
      const detail = vi.spyOn(directory, 'getCustomer');
      verifyAccessToken.mockClear();
      try {
        for (const headers of [
          {},
          { Authorization: 'Bearer customer' },
          { Authorization: 'Bearer legacy-admin' },
          { Cookie: '__Host-staff_session=unsupported' },
          ...['onboarding', 'mfa', 'recovery'].map((stage) => ({
            Cookie: `__Host-staff_flow=${stage}`,
          })),
        ] satisfies Record<string, string>[]) {
          for (const route of [
            path,
            `${path}/${fixture.active.id}`,
            `${path}/${absentId}`,
          ]) {
            const hasCredential = Boolean(
              headers.Authorization || headers.Cookie,
            );
            const denied = await http()
              .get(route)
              .set(headers)
              .set('x-role', 'ADMIN')
              .set('x-mfa-verified', 'true')
              .expect('Cache-Control', 'no-store')
              .expect(hasCredential ? 403 : 401);
            expect(denied.body).toEqual({
              error: {
                code: hasCredential ? 'FORBIDDEN' : 'AUTH_REQUIRED',
                message: hasCredential
                  ? 'Access denied'
                  : 'Authentication is required',
                details: [],
              },
            });
          }
        }
        expect(verifyAccessToken).not.toHaveBeenCalled();
        expect(list).not.toHaveBeenCalled();
        expect(detail).not.toHaveBeenCalled();
        await http()
          .get(path)
          .set('Cookie', testSession)
          .set('Authorization', 'Bearer legacy-admin')
          .expect(400);
      } finally {
        list.mockRestore();
        detail.mockRestore();
      }
    });

    it('lists mixed-status Customers through a test-only admitted Admin and the persisted grant', async () => {
      const response = await http()
        .get(path)
        .set('Cookie', testSession)
        .query({ limit: 2 })
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(response.body).toEqual({
        items: [fixture.suspended, fixture.active].map(
          ({ id, firstName, lastName, status, createdAt }) => ({
            id,
            firstName,
            lastName,
            status,
            createdAt: createdAt.toISOString(),
            providerOperation: 'NONE',
          }),
        ),
        total: 5,
        page: 1,
        limit: 2,
        totalPages: 3,
      });
      const literal = await http()
        .get(path)
        .set('Cookie', testSession)
        .query({ name: ' rates%_!\\ ' })
        .expect(200);
      expect(literal.body.total).toBe(1);
      expect(literal.body.items.map(({ id }: { id: string }) => id)).toEqual([
        fixture.punctuation.id,
      ]);
      await http()
        .get(path)
        .set('Cookie', testSession)
        .query({ email: fixture.active.email })
        .expect(400);
    });

    it('gives absent and wrong-namespace IDs the same safe 404', async () => {
      const { id, firstName, lastName, status, createdAt } =
        fixture.deactivated;
      const found = await http()
        .get(`${path}/${id}`)
        .set('Cookie', testSession)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(found.body).toEqual({
        id,
        firstName,
        lastName,
        status,
        createdAt: createdAt.toISOString(),
        providerOperation: 'NONE',
      });
      for (const hidden of [absentId, fixture.staff.id, fixture.admin.id]) {
        const missing = await http()
          .get(`${path}/${hidden}`)
          .set('Cookie', testSession)
          .expect('Cache-Control', 'no-store')
          .expect(404);
        expect(missing.body).toEqual({
          error: {
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource was not found',
            details: [],
          },
        });
      }
    });

    it('preserves the existing Customer bearer /me contract and its OWN permission', async () => {
      const response = await http()
        .get('/v1/me')
        .set('Authorization', 'Bearer customer')
        .expect(200);
      expect(response.body).toMatchObject({
        id: fixture.active.id,
        firstName: fixture.active.firstName,
        lastName: fixture.active.lastName,
        email: fixture.active.email,
        phone: fixture.active.phone,
        role: { code: fixture.active.role },
        status: fixture.active.status,
      });
      expect(response.body).not.toHaveProperty('providerOperation');
    });

    it('denies production credential and flow variants on all protected disclosures', async () => {
      for (const headers of [
        {},
        { Authorization: 'Bearer customer' },
        { Authorization: 'Bearer legacy-admin' },
        { Cookie: '__Host-staff_session=unsupported' },
        ...['onboarding', 'mfa', 'recovery'].map((flow) => ({
          Cookie: `__Host-staff_flow=${flow}`,
        })),
      ] satisfies Record<string, string>[]) {
        for (const [route, body] of [
          [searchRoute, searchBody],
          [revealRoute, purpose],
          [addressRoute, purpose],
        ] as const) {
          const denied = await http()
            .post(`${path}/${route}`)
            .set(headers)
            .set('x-role', 'ADMIN')
            .set('x-mfa-verified', 'true')
            .send(body)
            .expect('Cache-Control', 'no-store')
            .expect(headers.Authorization || headers.Cookie ? 403 : 401);
          expect(
            await logs().countBy({ requestId: denied.headers['x-request-id'] }),
          ).toBe(0);
        }
      }
    });

    it('returns only the exact email/phone mask and commits hit and Staff-miss Audit before responding', async () => {
      for (const [kind, value, maskedContact] of [
        [
          'EMAIL',
          ` ${fixture.active.email.toUpperCase()} `,
          'd***@example.test',
        ],
        ['PHONE', '0940 000-002', '+963******0002'],
        ['EMAIL', fixture.staff.email, undefined],
      ] as const) {
        const response = await disclose(searchRoute, {
          ...purpose,
          kind,
          value,
        })
          .expect('Cache-Control', 'no-store')
          .expect(200);
        expect(response.body).toEqual({
          items: maskedContact
            ? [
                {
                  id: fixture.active.id,
                  firstName: fixture.active.firstName,
                  lastName: fixture.active.lastName,
                  status: fixture.active.status,
                  maskedContact,
                },
              ]
            : [],
        });
        const row = await logs().findOneByOrFail({
          requestId: response.headers['x-request-id'],
        });
        expect(row).toMatchObject({
          action: 'CUSTOMER_CONTACT_SEARCHED',
          entityId: null,
          purposeCode: 'CUSTOMER_CONTACT_SEARCH',
        });
        expect(row.afterValue).toEqual({
          ...purpose,
          kind,
          matched: maskedContact !== undefined,
        });
      }
    });

    it('enforces independent persisted grants without requiring users.read', async () => {
      const grants = db.getRepository(RolePermissionEntity);
      const directory = await grantKey('users.read');
      await grants.delete(directory);
      try {
        const operations = [
          [searchRoute, searchBody, 'customers.contacts.search'],
          [revealRoute, purpose, 'customers.contacts.reveal'],
          [addressRoute, purpose, 'customers.addresses.read'],
        ] as const;
        for (const [route, body, code] of operations) {
          const key = await grantKey(code);
          await grants.delete(key);
          try {
            await disclose(route, body).expect(403);
            for (const [otherRoute, otherBody] of operations) {
              if (otherRoute !== route)
                await disclose(otherRoute, otherBody).expect(200);
            }
          } finally {
            await grants.insert({ ...key, scope: PermissionScope.ALL });
          }
        }
      } finally {
        await grants.insert({ ...directory, scope: PermissionScope.ALL });
      }
    });

    it('rechecks the exact persisted grant after the guard succeeds and before disclosure', async () => {
      const roles = app.get(RolesService);
      const original = roles.getPermissionScope.bind(roles);
      const grant = await grantKey('customers.contacts.reveal');
      const grants = db.getRepository(RolePermissionEntity);
      const check = vi
        .spyOn(roles, 'getPermissionScope')
        .mockImplementationOnce(async (...args) => {
          const scope = await original(...args);
          expect(scope).toBe(PermissionScope.ALL);
          await grants.update(grant, { scope: PermissionScope.OWN });
          return scope;
        });
      try {
        const denied = await disclose(revealRoute).expect(403);
        expect(
          await logs().countBy({ requestId: denied.headers['x-request-id'] }),
        ).toBe(0);
        expect(denied.text).not.toContain(fixture.active.email);
      } finally {
        check.mockRestore();
        await grants.update(grant, { scope: PermissionScope.ALL });
      }
    });

    it('reveals only canonical contact fields and gives the same 404 for Staff and absent targets', async () => {
      const { id, email, phone } = fixture.active;
      const response = await disclose(revealRoute, {
        purpose: 'SECURITY_REVIEW',
      })
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(response.body).toEqual({ id, email, phone });
      const row = await logs().findOneByOrFail({
        requestId: response.headers['x-request-id'],
      });
      expect(row).toMatchObject({
        entityId: id,
        purposeCode: 'CUSTOMER_CONTACT_REVEAL',
        afterValue: { purpose: 'SECURITY_REVIEW' },
      });
      for (const hidden of [fixture.staff.id, absentId]) {
        for (const route of ['contact-reveal', 'addresses/read']) {
          await disclose(`${hidden}/${route}`).expect(404, {
            error: {
              code: 'RESOURCE_NOT_FOUND',
              message: 'Resource was not found',
              details: [],
            },
          });
        }
      }
    });

    it('returns a stable owned address page, audits count only, and preserves the Customer OWN route', async () => {
      const response = await disclose(addressRoute, {
        ...purpose,
        page: 1,
        limit: 1,
      })
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(response.body).toMatchObject({
        items: [
          { id: addresses.latest, areaId: addresses.areaId, isCovered: true },
        ],
        total: 2,
        page: 1,
        limit: 1,
        totalPages: 2,
      });
      expect(response.body.items[0]).not.toHaveProperty('accessNotes');
      const row = await logs().findOneByOrFail({
        requestId: response.headers['x-request-id'],
      });
      expect(row).toMatchObject({
        purposeCode: 'CUSTOMER_ADDRESS_READ',
        entityId: fixture.active.id,
      });
      expect(row.afterValue).toEqual({ ...purpose, returnedCount: 1 });
      await http()
        .get(`/v1/addresses/${addresses.latest}`)
        .set('Authorization', 'Bearer customer')
        .expect(200)
        .expect(({ body }) =>
          expect(body.accessNotes).toBe(addresses.accessNotes),
        );
      await http()
        .get(`/v1/addresses/${addresses.latest}`)
        .set('Authorization', 'Bearer other-customer')
        .expect(404);
    });

    it('withholds a protected response and rolls back Audit after a real Audit FK failure', async () => {
      const service = app.get(AuditService);
      const original = service.append.bind(service);
      const append = vi
        .spyOn(service, 'append')
        .mockImplementationOnce(async (manager, event) => {
          await original(manager, event);
          if (event.action !== 'CUSTOMER_CONTACT_REVEALED')
            throw new Error('Expected a USER audit fixture');
          await original(manager, {
            ...event,
            principal: { type: WorkflowActorType.USER, actorId: randomUUID() },
          });
        });
      try {
        const failure = await disclose(revealRoute)
          .expect('Cache-Control', 'no-store')
          .expect(500);
        expect(failure.body).toEqual({
          error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Internal server error',
            details: [],
          },
        });
        expect(
          await logs().countBy({ requestId: failure.headers['x-request-id'] }),
        ).toBe(0);
      } finally {
        append.mockRestore();
      }
    });
  },
);
