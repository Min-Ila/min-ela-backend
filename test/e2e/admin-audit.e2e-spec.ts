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

import { AdminAuditQueryService } from '../../project/src/audit/admin-audit-query.service.js';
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
} from '../support/admin-customer-fixtures.js';

const path = '/v1/admin/audit-events';
const purpose = { purpose: 'AUDIT_REVIEW' };
const target = '20000000-0000-4000-8000-000000000001';
const absent = '20000000-0000-4000-8000-000000000099';
const privateValue = 'private-fixture-data';

function identity(
  actor: { auth0Id: string },
  app: 'customer' | 'staff',
): JwtIdentity {
  return {
    auth0Id: actor.auth0Id,
    clientId: `${app}-app`,
    connection: `${app}-connection`,
    issuedAt: 1,
    expiresAt: 2,
    tokenBinding: randomUUID(),
  };
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Administrative Audit HTTP (PostgreSQL)',
  () => {
    let app: NestExpressApplication<Server>;
    let db: DataSource;
    let admin: UserEntity;
    const sessionId = randomUUID();
    const cookie = `__Host-staff_session=${sessionId}`;
    const admittedIdentity: BearerIdentityContext = {
      kind: 'bearer-identity',
      identity: identity(fixture.admin, 'staff'),
    };
    const verifyAccessToken = vi.fn(async (token: string) => {
      if (token === 'customer') return identity(fixture.active, 'customer');
      if (token === 'legacy-admin') return admittedIdentity.identity;
      throw new Error('Unknown fixture token');
    });
    const assertCurrent = vi.fn(
      async (
        manager: EntityManager,
        authentication: Extract<
          AuthenticationContext,
          { kind: 'staff-session' }
        >,
      ) => {
        expect(manager.queryRunner?.isTransactionActive).toBe(true);
        expect(authentication.sessionId).toBe(sessionId);
        expect(authentication.account.id).toBe(admin.id);
      },
    );
    const http = () => request(app.getHttpServer());
    const list = () => http().get(path).set('Cookie', cookie);
    const read = (eventId = target) =>
      http().post(`${path}/${eventId}/details`).set('Cookie', cookie);
    const logs = () => db.getRepository(AuditLogEntity);

    async function grantKey(code: string) {
      const permission = await db
        .getRepository(PermissionEntity)
        .findOneByOrFail({ code });
      return { roleId: admin.roleId, permissionId: permission.id };
    }

    beforeAll(async () => {
      const database = 'min_ela_admin_audit_http_test';
      db = await prepareAdminCustomerDatabase(database, async (historical) => {
        await historical.getRepository(AuditLogEntity).insert({
          id: target,
          actorType: WorkflowActorType.USER,
          actorId: fixture.active.id,
          action: 'USER_EMAIL_UPDATED',
          entityType: 'user',
          entityId: fixture.active.id,
          eventCategory: 'SECURITY',
          eventVersion: 1,
          requestId: randomUUID(),
          actorRef: privateValue,
          reasonCode: 'SECURITY_RISK',
          ipAddress: '192.0.2.42',
          afterValue: { changedFields: ['email'], recoveryProtectionHours: 24 },
          createdAt: new Date(Date.now() - 60_000),
        });
      });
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
        DB_DATABASE: database,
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
                  headers.authorization === undefined
                ) {
                  return admittedIdentity;
                }
                return production.verifyIdentity(context, intent);
              },
              admitAccount(
                verified: BearerIdentityContext,
                intent: ProtectedAuthenticationIntent,
              ) {
                if (
                  verified === admittedIdentity &&
                  intent === AuthenticationIntent.STAFF_PROTECTED
                ) {
                  return {
                    kind: 'staff-session',
                    sessionId,
                    account: admin,
                  } satisfies AuthenticationContext;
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

    it('denies production credentials and caller-supplied role and assurance on both routes', async () => {
      const service = app.get(AdminAuditQueryService);
      const listEvents = vi.spyOn(service, 'listAuditEvents');
      const readDetails = vi.spyOn(service, 'readAuditDetails');
      try {
        for (const headers of [
          {},
          { Authorization: 'Bearer customer' },
          { Authorization: 'Bearer legacy-admin' },
          { Cookie: '__Host-staff_session=unsupported' },
          { Cookie: '__Host-staff_flow=onboarding' },
          { Cookie: '__Host-staff_flow=mfa' },
          { Cookie: '__Host-staff_flow=recovery' },
          { 'X-Role': 'ADMIN', 'X-Assurance': 'verified' },
        ]) {
          const status = headers.Authorization || headers.Cookie ? 403 : 401;
          await http()
            .get(path)
            .set(headers as Record<string, string>)
            .expect('Cache-Control', 'no-store')
            .expect(status);
          await http()
            .post(`${path}/${target}/details`)
            .set(headers as Record<string, string>)
            .send(purpose)
            .expect(status);
        }
        expect(listEvents).not.toHaveBeenCalled();
        expect(readDetails).not.toHaveBeenCalled();
        expect(verifyAccessToken).not.toHaveBeenCalled();
        expect(
          await logs().countBy({ action: 'AUDIT_DETAILS_DISCLOSED' }),
        ).toBe(0);
      } finally {
        listEvents.mockRestore();
        readDetails.mockRestore();
      }
    });

    it('serves a bounded no-store metadata DTO only for a trusted Staff Admin', async () => {
      const response = await list()
        .query({ action: 'USER_EMAIL_UPDATED', limit: '1' })
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(response.body).toMatchObject({
        items: [{ id: target, entityId: fixture.active.id }],
        total: 1,
        page: 1,
        limit: 1,
        totalPages: 1,
      });
      expect(Object.keys(response.body.items[0]).sort()).toEqual([
        'action',
        'actorId',
        'actorType',
        'category',
        'createdAt',
        'entityId',
        'entityType',
        'eventVersion',
        'id',
        'operationId',
        'requestId',
      ]);
      expect(response.text).not.toContain(privateValue);
      expect(await logs().countBy({ action: 'AUDIT_DETAILS_DISCLOSED' })).toBe(
        0,
      );
    });

    it('returns a safe no-store detail after committing one Audit with server correlation', async () => {
      const callerRequest = randomUUID();
      const response = await read()
        .set('X-Request-Id', callerRequest)
        .send(purpose)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(Object.keys(response.body).sort()).toEqual([
        'actorRef',
        'changes',
        'event',
        'purposeCode',
        'reasonCode',
      ]);
      expect(response.body).toMatchObject({
        event: { id: target },
        actorRef: null,
        reasonCode: null,
        purposeCode: null,
        changes: [{ field: 'changedFields', after: 'email' }],
      });
      expect(response.text).not.toMatch(
        /private-fixture-data|192\.0\.2\.42|recoveryProtectionHours|beforeValue|afterValue/,
      );
      const requestId = String(response.headers['x-request-id']);
      expect(requestId).not.toBe(callerRequest);
      const written = await logs().findBy({ requestId });
      expect(written).toMatchObject([
        {
          entityType: 'audit_event',
          entityId: target,
          action: 'AUDIT_DETAILS_DISCLOSED',
          actorId: admin.id,
          purposeCode: 'AUDIT_DETAIL_READ',
          afterValue: purpose,
          beforeValue: null,
        },
      ]);
      expect(await logs().countBy({ requestId: callerRequest })).toBe(0);
    });

    it('enforces independent grants before resolving the target', async () => {
      const grants = db.getRepository(RolePermissionEntity);
      const metadata = await grantKey('audit.read');
      const details = await grantKey('audit.details.read');
      try {
        await grants.delete(metadata);
        await list().expect(403);
        await read().send(purpose).expect(200);
        await grants.insert({ ...metadata, scope: PermissionScope.ALL });
        await grants.delete(details);
        await list().expect(200);
        const forbidden = await read(absent).send(purpose).expect(403);
        expect(
          await logs().countBy({
            requestId: String(forbidden.headers['x-request-id']),
          }),
        ).toBe(0);
      } finally {
        await grants.upsert(
          [
            { ...metadata, scope: PermissionScope.ALL },
            { ...details, scope: PermissionScope.ALL },
          ],
          ['roleId', 'permissionId'],
        );
      }
    });

    it('rechecks the exact detail grant after the guard and before disclosure', async () => {
      const grants = db.getRepository(RolePermissionEntity);
      const key = await grantKey('audit.details.read');
      const roles = app.get(RolesService);
      const lookup = roles.getPermissionScope.bind(roles);
      const guardScope = vi
        .spyOn(roles, 'getPermissionScope')
        .mockImplementationOnce(async (...args) => {
          const scope = await lookup(...args);
          expect(scope).toBe(PermissionScope.ALL);
          await grants.delete(key);
          return scope;
        });
      try {
        const response = await read().send(purpose).expect(403);
        expect(
          await logs().countBy({
            requestId: String(response.headers['x-request-id']),
          }),
        ).toBe(0);
      } finally {
        guardScope.mockRestore();
        await grants.upsert({ ...key, scope: PermissionScope.ALL }, [
          'roleId',
          'permissionId',
        ]);
      }
    });

    it('returns the existing safe missing-resource envelope without an Audit insert', async () => {
      const response = await read(absent)
        .send(purpose)
        .expect('Cache-Control', 'no-store')
        .expect(404);
      expect(response.body).toEqual({
        error: {
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource was not found',
          details: [],
        },
      });
      expect(
        await logs().countBy({
          requestId: String(response.headers['x-request-id']),
        }),
      ).toBe(0);
    });

    it('sanitizes invalid filter, time, UUID, query and body input', async () => {
      for (const invalid of [
        () => list().query({ [privateValue]: 'invalid' }),
        () => list().query({ from: '2026-01-01T00:00:00', page: '1.0' }),
        () => read(privateValue).send(purpose),
        () => read().query({ purpose: privateValue }).send(purpose),
        () => read().send({ ...purpose, [privateValue]: privateValue }),
        () => read().send({ purpose: null }),
      ]) {
        const response = await invalid()
          .expect('Cache-Control', 'no-store')
          .expect(400);
        expect(response.body).toEqual({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Validation failed',
            details: [],
          },
        });
        expect(response.text).not.toContain(privateValue);
      }
    });

    it('sanitizes a failed mandatory Audit and returns no target data', async () => {
      const write = vi
        .spyOn(app.get(AuditService), 'append')
        .mockRejectedValueOnce(new Error(privateValue));
      try {
        const response = await read()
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
        expect(
          await logs().countBy({
            requestId: String(response.headers['x-request-id']),
          }),
        ).toBe(0);
      } finally {
        write.mockRestore();
      }
    });

    it('preserves the existing Customer bearer identity and OWN access', async () => {
      const me = await http()
        .get('/v1/me')
        .set('Authorization', 'Bearer customer')
        .expect(200);
      expect(me.body).toMatchObject({ id: fixture.active.id });
      await http()
        .get(path)
        .set('Authorization', 'Bearer customer')
        .expect(403);
    });
  },
);
