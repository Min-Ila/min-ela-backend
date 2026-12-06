import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Module, type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
import { configureApp } from '../../project/src/config/configure-app.js';
import type { Environment } from '../../project/src/config/env.validation.js';
import { PermissionsController } from '../../project/src/permissions/permissions.controller.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { PermissionsModule } from '../../project/src/permissions/permissions.module.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { RolesController } from '../../project/src/roles/roles.controller.js';
import { RolesModule } from '../../project/src/roles/roles.module.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UsersService } from '../../project/src/users/users.service.js';
import {
  directoryFixtures as fixture,
  prepareAdminCustomerDatabase,
} from '../support/admin-customer-fixtures.js';

// Test-only registration of the future R3 HTTP contract.
@Module({
  imports: [RolesModule, PermissionsModule],
  controllers: [RolesController, PermissionsController],
})
class RbacInspectionTestModule {}

const rolesPath = '/v1/admin/roles';
const permissionsPath = '/v1/admin/permissions';
const grantsPath = (id: number) => `${rolesPath}/${id}/permissions`;
const database = 'min_ela_admin_rbac_http_test';
const ungrantedCodes = [
  'areas.create',
  'pricing.taxes.create',
  'pricing.taxes.replace',
];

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
  'Dormant RBAC inspection HTTP (PostgreSQL)',
  () => {
    let productionApp: NestExpressApplication<Server>;
    let testApp: NestExpressApplication<Server>;
    let db: DataSource;
    let admin: UserEntity;
    const sessionId = randomUUID();
    const cookie = `__Host-staff_session=${sessionId}`;
    const admitted: BearerIdentityContext = {
      kind: 'bearer-identity',
      identity: identity(fixture.admin, 'staff'),
    };
    const customer = identity(fixture.active, 'customer');
    const verifyAccessToken = vi.fn(async (token: string) => {
      if (token === 'customer') return customer;
      if (token === 'legacy-admin') return admitted.identity;
      throw new Error('Unknown fixture token');
    });
    const inspect = (path: string) =>
      request(testApp.getHttpServer()).get(path).set('Cookie', cookie);

    async function createApp(futureRbac: boolean) {
      const { AppModule } = await import('../../project/src/app.module.js');
      const builder = Test.createTestingModule({
        imports: futureRbac
          ? [AppModule, RbacInspectionTestModule]
          : [AppModule],
      })
        .overrideProvider(getDataSourceToken())
        .useValue(db)
        .overrideProvider(RedisService)
        .useValue({})
        .overrideProvider(JwtVerificationService)
        .useValue({ verifyAccessToken });

      if (futureRbac) {
        builder.overrideProvider(AccountAccessService).useFactory({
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
                  return admitted;
                }
                return production.verifyIdentity(context, intent);
              },
              async admitAccount(
                verified: BearerIdentityContext,
                intent: ProtectedAuthenticationIntent,
              ) {
                if (
                  verified === admitted &&
                  intent === AuthenticationIntent.STAFF_PROTECTED
                ) {
                  return {
                    kind: 'staff-session',
                    sessionId,
                    account: await db.getRepository(UserEntity).findOneOrFail({
                      where: { id: admin.id },
                      relations: { role: true },
                    }),
                  } satisfies AuthenticationContext;
                }
                return production.admitAccount(verified, intent);
              },
            };
          },
        });
      }

      const module = await builder.compile();
      const app = module.createNestApplication<NestExpressApplication<Server>>({
        logger: false,
      });
      configureApp(app);
      await app.init();
      return app;
    }

    beforeAll(async () => {
      db = await prepareAdminCustomerDatabase(database);
      admin = await db
        .getRepository(UserEntity)
        .findOneByOrFail({ id: fixture.admin.id });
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
      productionApp = await createApp(false);
      testApp = await createApp(true);
    }, 20_000);

    afterAll(async () => {
      try {
        try {
          await testApp?.close();
        } finally {
          await productionApp?.close();
        }
      } finally {
        if (db?.isInitialized) await db.destroy();
        vi.unstubAllEnvs();
      }
    });

    it('leaves all three paths absent from production and denies unsupported admission on the test mount', async () => {
      for (const path of [
        rolesPath,
        permissionsPath,
        grantsPath(admin.roleId),
      ]) {
        await request(productionApp.getHttpServer())
          .get(path)
          .set('Cookie', cookie)
          .expect(404);
        for (const headers of [
          {},
          { Authorization: 'Bearer customer' },
          { Authorization: 'Bearer legacy-admin' },
          { Cookie: '__Host-staff_session=unsupported' },
          ...['onboarding', 'mfa', 'recovery'].map((flow) => ({
            Cookie: `__Host-staff_flow=${flow}`,
          })),
        ] satisfies Record<string, string>[]) {
          await request(testApp.getHttpServer())
            .get(path)
            .set(headers)
            .set('X-Role', 'ADMIN')
            .set('X-MFA-Verified', 'true')
            .expect(headers.Authorization || headers.Cookie ? 403 : 401);
        }
      }
    });

    it('lists the five persisted roles and the permission definitions, including all ungranted definitions', async () => {
      const roles = (
        await db.getRepository(RoleEntity).find({ order: { id: 'ASC' } })
      ).map(({ id, code, name }) => ({ id, code, name }));
      expect(roles.map(({ code }) => code).sort()).toEqual(
        Object.values(RoleCode).sort(),
      );
      await inspect(rolesPath)
        .expect('Cache-Control', 'no-store')
        .expect(200, roles);

      const definitions = (
        await db.getRepository(PermissionEntity).find({ order: { id: 'ASC' } })
      ).map(({ id, code, name }) => ({ id, code, name }));
      expect(definitions).toHaveLength(159);
      for (const page of [1, 2]) {
        await inspect(permissionsPath)
          .query({ page, limit: 100 })
          .expect('Cache-Control', 'no-store')
          .expect(200, {
            items: definitions.slice((page - 1) * 100, page * 100),
            total: definitions.length,
            page,
            limit: 100,
            totalPages: 2,
          });
      }
      const grants = await db.getRepository(RolePermissionEntity).find();
      const grantedIds = new Set(
        grants.map(({ permissionId }) => permissionId),
      );
      expect(
        definitions
          .filter(({ id }) => !grantedIds.has(id))
          .map(({ code }) => code)
          .sort(),
      ).toEqual(ungrantedCodes);
      for (const code of ungrantedCodes) {
        const expected = definitions.filter((definition) =>
          definition.code.toUpperCase().includes(code.toUpperCase()),
        );
        expect(expected).toHaveLength(1);
        await inspect(permissionsPath)
          .query({ search: ` ${code.toUpperCase()} ` })
          .expect(200, {
            items: expected,
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          });
      }
    });

    it('projects each fixed role and its stored grants and returns the sanitized unknown-role response', async () => {
      const roles = await db.getRepository(RoleEntity).find();
      let total = 0;
      for (const { id, code, name } of roles) {
        const grants = await db.getRepository(RolePermissionEntity).find({
          where: { roleId: id },
          relations: { permission: true },
          order: { permissionId: 'ASC' },
        });
        total += grants.length;
        await inspect(grantsPath(id))
          .expect('Cache-Control', 'no-store')
          .expect(200, {
            role: { id, code, name },
            permissions: grants.map(({ permissionId, permission, scope }) => ({
              permissionId,
              code: permission.code,
              name: permission.name,
              scope,
            })),
          });
      }
      expect(total).toBe(197);
      await inspect(grantsPath(2_147_483_647))
        .expect('Cache-Control', 'no-store')
        .expect(404, {
          error: {
            code: 'ROLE_NOT_FOUND',
            message: 'Role was not found',
            details: [],
          },
        });
    });

    it('enforces each independent persisted ALL grant and leaves the Customer permissions contract intact', async () => {
      const grants = db.getRepository(RolePermissionEntity);
      const operations = [
        [rolesPath, 'roles.read'],
        [permissionsPath, 'permissions.read'],
        [grantsPath(admin.roleId), 'roles.permissions.read'],
      ] as const;
      for (const [path, code] of operations) {
        const { id: permissionId } = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code });
        const key = { roleId: admin.roleId, permissionId };
        const original = await grants.findOneByOrFail(key);
        expect(original.scope).toBe(PermissionScope.ALL);
        await grants.delete(key);
        try {
          await inspect(path).expect(403);
          for (const [other] of operations)
            if (other !== path) await inspect(other).expect(200);
        } finally {
          await grants.insert(original);
        }
      }

      const response = await request(productionApp.getHttpServer())
        .get('/v1/me/permissions')
        .set('Authorization', 'Bearer customer')
        .expect('Cache-Control', 'no-store')
        .expect(200);
      const { id } = await db
        .getRepository(RoleEntity)
        .findOneByOrFail({ code: RoleCode.CUSTOMER });
      const customerGrants = await grants.find({
        where: { roleId: id },
        relations: { permission: true },
        order: { permissionId: 'ASC' },
      });
      expect(response.body).toEqual(
        customerGrants.map(({ permission, scope }) => ({
          permissionCode: permission.code,
          scope,
        })),
      );
      expect(response.body).toContainEqual({
        permissionCode: 'account.permissions.read',
        scope: PermissionScope.OWN,
      });
    });
  },
);
