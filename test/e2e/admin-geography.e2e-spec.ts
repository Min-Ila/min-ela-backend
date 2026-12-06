import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { DataSource, EntityManager } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditLogEntity } from '../../project/src/audit/audit-log.entity.js';
import { AccountAccessService } from '../../project/src/auth/account-access.service.js';
import type { AuthenticationContext } from '../../project/src/auth/auth-request.interface.js';
import type { JwtIdentity } from '../../project/src/auth/jwt-identity.interface.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import { StaffSessionRevalidator } from '../../project/src/auth/staff-session-revalidator.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { DeliveryZone } from '../../project/src/geography/entities/delivery-zone.entity.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import {
  adminStaffAdmission,
  directoryFixtures as fixture,
  prepareAdminCustomerDatabase,
  seedAdminCustomerAddresses,
} from '../support/admin-customer-fixtures.js';

const collection = {
  governorates: '/v1/admin/governorates',
  zones: '/v1/admin/delivery-zones',
  areas: '/v1/admin/areas',
} as const;
const database = 'min_ela_admin_geography_http_test';

function identity(
  auth0Id: string,
  application: 'customer' | 'staff',
): JwtIdentity {
  return {
    auth0Id,
    clientId: application + '-app',
    connection: application + '-connection',
    issuedAt: 1,
    expiresAt: 2,
    tokenBinding: randomUUID(),
  };
}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Administrative Geography HTTP (PostgreSQL)',
  () => {
    let app: NestExpressApplication<Server>;
    let db: DataSource;
    let admin: UserEntity;
    let seeded: Awaited<ReturnType<typeof seedAdminCustomerAddresses>>;
    let zone: DeliveryZone;
    let cookie: string;
    let nonAdminCookie: string;
    let inactiveCookie: string;
    const sessionId = randomUUID();
    const staff = adminStaffAdmission();
    const adminIdentity = identity(fixture.admin.auth0Id, 'staff');
    const customerIdentity = identity(fixture.active.auth0Id, 'customer');

    const verifyAccessToken = vi.fn(async (token: string) => {
      if (token === 'customer') return customerIdentity;
      if (token === 'legacy-admin') return adminIdentity;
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
    const rename = (id: string | number = zone.id) =>
      http()
        .patch(collection.zones + '/' + id + '/name')
        .set('Cookie', cookie);
    const account = (id: string) =>
      db.getRepository(UserEntity).findOneOrFail({
        where: { id },
        relations: { role: true },
      });

    beforeAll(async () => {
      db = await prepareAdminCustomerDatabase(database);
      seeded = await seedAdminCustomerAddresses(db);
      zone = await db.getRepository(DeliveryZone).findOneByOrFail({
        name: 'Disclosure fixture zone',
      });
      admin = await account(fixture.admin.id);
      cookie = staff.attach(sessionId, admin, adminIdentity);
      const operations = await account(fixture.staff.id);
      nonAdminCookie = staff.attach(
        randomUUID(),
        operations,
        identity(operations.auth0Id, 'staff'),
      );
      inactiveCookie = staff.attach(
        randomUUID(),
        { ...admin, status: fixture.suspended.status },
        adminIdentity,
      );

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
        .useFactory(staff.provider)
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

    const operations = [
      ['get', collection.governorates, 'governorates.read'],
      ['patch', collection.governorates + '/1/status', 'governorates.update'],
      ['get', collection.zones, 'delivery_zones.read'],
      ['post', collection.zones, 'delivery_zones.create'],
      ['patch', collection.zones + '/1/status', 'delivery_zones.update'],
      ['get', collection.areas, 'areas.read'],
      ['patch', collection.areas + '/delivery-zone', 'areas.update'],
      ['patch', collection.zones + '/1/name', 'delivery_zones.update'],
    ] as const;

    it('denies all eight routes for anonymous, bearer and unavailable Staff credentials', async () => {
      for (const [verb, path] of operations) {
        await http()[verb](path).expect(401);
        for (const headers of [
          { Authorization: 'Bearer customer' },
          { Authorization: 'Bearer legacy-admin' },
          { Cookie: '__Host-staff_session=unrecognized' },
          { Cookie: '__Host-staff_flow=unrecognized' },
        ] as Record<string, string>[]) {
          await http()
            [verb](path)
            .set(headers)
            .set('X-Role', 'ADMIN')
            .set('X-MFA-Verified', 'true')
            .expect(403, {
              error: {
                code: 'FORBIDDEN',
                message: 'Access denied',
                details: [],
              },
            });
        }
      }
      expect(verifyAccessToken).not.toHaveBeenCalled();
      expect(assertCurrent).not.toHaveBeenCalled();
    });

    it.each(operations)(
      '%s %s checks its exact independent grant',
      async (verb, path, code) => {
        const permission = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code });
        const grants = db.getRepository(RolePermissionEntity);
        const key = { roleId: admin.roleId, permissionId: permission.id };

        try {
          await grants.update(key, { scope: PermissionScope.OWN });
          await http()[verb](path).set('Cookie', cookie).expect(403);
          const independent =
            code === 'governorates.read'
              ? collection.zones
              : collection.governorates;
          await http().get(independent).set('Cookie', cookie).expect(200);
          await grants.delete(key);
          await http()[verb](path).set('Cookie', cookie).expect(403);
        } finally {
          await grants.upsert({ ...key, scope: PermissionScope.ALL }, [
            'roleId',
            'permissionId',
          ]);
        }
      },
    );

    it('denies trusted fixture sessions without an eligible active Admin account', async () => {
      for (const deniedCookie of [nonAdminCookie, inactiveCookie]) {
        await http()
          .get(collection.governorates)
          .set('Cookie', deniedCookie)
          .expect(403);
        await http()
          .patch(collection.zones + '/' + zone.id + '/name')
          .set('Cookie', deniedCookie)
          .set('Idempotency-Key', randomUUID())
          .send({ name: 'Denied rename' })
          .expect(403);
      }
    });

    it('preserves all seven contracts and returns the existing zone DTO for rename and replay', async () => {
      for (const path of Object.values(collection)) {
        const response = await http()
          .get(path)
          .set('Cookie', cookie)
          .expect(200);
        expect(response.body).toBeInstanceOf(Array);
      }
      const root =
        collection.governorates + '/' + seeded.governorate.id + '/status';
      const status = await http()
        .patch(root)
        .set('Cookie', cookie)
        .send({ isActive: true })
        .expect(200);
      expect(status.body).toMatchObject({
        id: seeded.governorate.id,
        isActive: true,
      });
      const created = await http()
        .post(collection.zones)
        .set('Cookie', cookie)
        .send({ name: '  HTTP Geography zone  ' })
        .expect(201);
      expect(created.body).toMatchObject({
        name: 'HTTP Geography zone',
        isServiceable: false,
      });

      const id = created.body.id as number;
      const enabled = await http()
        .patch(collection.zones + '/' + id + '/status')
        .set('Cookie', cookie)
        .send({ isServiceable: true })
        .expect(200);
      const assigned = await http()
        .patch(collection.areas + '/delivery-zone')
        .set('Cookie', cookie)
        .send({ areaIds: [seeded.areaId], deliveryZoneId: id })
        .expect(200);
      expect(assigned.body).toMatchObject([
        {
          id: seeded.areaId,
          governorateId: seeded.governorate.id,
          deliveryZoneId: id,
          isCovered: true,
        },
      ]);

      const key = randomUUID();
      const name = '\u062f\u0645\u0634\u0642\n\u4e2d\u6587';
      const suppliedRequestId = randomUUID();
      const result = await rename('00' + id)
        .set('Idempotency-Key', key)
        .set('X-Request-Id', suppliedRequestId)
        .send({ name: ' ' + name + ' ' })
        .expect(200);
      expect(result.body).toEqual({
        id,
        name,
        isServiceable: true,
        createdAt: enabled.body.createdAt,
        updatedAt: expect.any(String),
      });
      const replay = await rename(id)
        .set('Idempotency-Key', key)
        .send({ name })
        .expect(200);
      expect(replay.body).toEqual(result.body);
      expect(result.get('X-Request-Id')).not.toBe(suppliedRequestId);
      expect(
        await db.getRepository(AuditLogEntity).findBy({
          action: 'DELIVERY_ZONE_RENAMED',
          entityId: String(id),
        }),
      ).toMatchObject([
        {
          actorId: admin.id,
          requestId: result.get('X-Request-Id'),
          beforeValue: { name: 'HTTP Geography zone' },
          afterValue: { name },
        },
      ]);
    });

    it('preserves the validation, key, not-found and conflict envelopes', async () => {
      const header = 'Idempotency-Key';
      const name = 'Other zone rename';
      await rename()
        .send({ name })
        .expect(400)
        .expect(({ body }) =>
          expect(body.error.code).toBe('INVALID_IDEMPOTENCY_KEY'),
        );
      await rename()
        .set(header, 'invalid key')
        .send({ name })
        .expect(400)
        .expect(({ body }) =>
          expect(body.error.code).toBe('INVALID_IDEMPOTENCY_KEY'),
        );
      for (const body of [
        {},
        { name: null },
        { name: 5 },
        { name: '   ' },
        { name, reason: 'unexpected' },
      ]) {
        await rename()
          .set(header, randomUUID())
          .send(body)
          .expect(400)
          .expect(({ body: response }) =>
            expect(response.error.code).toBe('VALIDATION_ERROR'),
          );
      }
      await rename('2147483648')
        .set(header, randomUUID())
        .send({ name })
        .expect(400)
        .expect(({ body }) => expect(body.error.code).toBe('VALIDATION_ERROR'));
      await rename('2147483647')
        .set(header, randomUUID())
        .send({ name })
        .expect(404)
        .expect(({ body }) =>
          expect(body.error.code).toBe('DELIVERY_ZONE_NOT_FOUND'),
        );

      const duplicate = await db
        .getRepository(DeliveryZone)
        .save({ name, isServiceable: false });
      await rename()
        .set(header, randomUUID())
        .send({ name })
        .expect(409)
        .expect(({ body }) =>
          expect(body.error.code).toBe('DELIVERY_ZONE_NAME_ALREADY_EXISTS'),
        );
      const key = randomUUID();
      await rename(duplicate.id).set(header, key).send({ name }).expect(200);
      await rename(duplicate.id)
        .set(header, key)
        .send({ name: 'Changed intent' })
        .expect(409)
        .expect(({ body }) =>
          expect(body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT'),
        );
    });

    it('preserves public Geography and Customer-owned address coverage', async () => {
      await http()
        .get('/v1/governorates')
        .expect(200)
        .expect(({ body }) =>
          expect(body).toEqual(
            expect.arrayContaining([
              {
                id: seeded.governorate.id,
                name: seeded.governorate.name,
                code: seeded.governorate.code,
              },
            ]),
          ),
        );
      await http()
        .get('/v1/governorates/' + seeded.governorate.id + '/areas')
        .expect(200)
        .expect(({ body }) =>
          expect(body).toEqual([
            {
              id: seeded.areaId,
              name: 'Disclosure fixture area',
              isCovered: true,
            },
          ]),
        );
      await http()
        .get('/v1/addresses')
        .set('Authorization', 'Bearer customer')
        .expect(200)
        .expect(({ body }) =>
          expect(body.map(({ id }: { id: string }) => id).sort()).toEqual([
            seeded.older,
            seeded.latest,
          ]),
        );
      await http()
        .get('/v1/addresses/' + seeded.other)
        .set('Authorization', 'Bearer customer')
        .expect(404);
    });
  },
);
