import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { ForbiddenException, Global, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditLogEntity } from '../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../project/src/audit/audit.service.js';
import {
  AdminModule,
  AdminReleaseHttpModule,
} from '../../project/src/admin/admin.module.js';
import { productionAdminRelease } from '../../project/src/admin/admin-release.js';
import { AdminAuditModule } from '../../project/src/audit/admin-audit.module.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import { StaffSessionRevalidator } from '../../project/src/auth/staff-session-revalidator.js';
import { StaffSessions } from '../../project/src/auth/staff-sessions.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { seedPackages } from '../../project/src/database/seeds/packages.seed.js';
import { seedServiceComponents } from '../../project/src/database/seeds/service-components.seed.js';
import { seedServices } from '../../project/src/database/seeds/services.seed.js';
import { CatalogAccessService } from '../../project/src/catalog/controllers/admin-catalog.guard.js';
import { Package } from '../../project/src/catalog/entities/package.entity.js';
import { ServiceComponent } from '../../project/src/catalog/entities/service-component.entity.js';
import { Service } from '../../project/src/catalog/entities/service.entity.js';
import { CatalogImagePurpose } from '../../project/src/files/constants/catalog-image-policy.js';
import { FileEntity } from '../../project/src/files/entities/file.entity.js';
import { FileReconcileState } from '../../project/src/files/enums/file-reconcile-state.enum.js';
import { FileStatus } from '../../project/src/files/enums/file-status.enum.js';
import { CloudinaryStorageService } from '../../project/src/files/services/cloudinary-storage.service.js';
import { FILE_PUBLICATION_AUTHORITY } from '../../project/src/files/services/file-publication-policy.js';
import { PermissionEntity } from '../../project/src/permissions/permission.entity.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RolePermissionEntity } from '../../project/src/roles/role-permission.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UserStatus } from '../../project/src/users/user-status.enum.js';
import {
  directoryFixtures,
  prepareAdminCustomerDatabase,
} from '../support/admin-customer-fixtures.js';
import {
  testFilePublicationAuthority,
  trustedFileEvidence,
} from '../support/file-evidence.js';

const database = 'min_ela_admin_catalog_http_test';
const signExactOriginal = vi.fn(testFilePublicationAuthority.signExactOriginal);

@Global()
@Module({
  providers: [
    {
      provide: FILE_PUBLICATION_AUTHORITY,
      useValue: { ...testFilePublicationAuthority, signExactOriginal },
    },
  ],
  exports: [FILE_PUBLICATION_AUTHORITY],
})
class FilePublicationFixtureModule {}

@Module({
  imports: [
    AdminAuditModule,
    AdminReleaseHttpModule.compose({
      ...productionAdminRelease,
      R0: true,
      R5: true,
      R6: true,
    }),
  ],
})
class CatalogReleaseFixtureModule {}

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Administrative Catalog HTTP (PostgreSQL)',
  () => {
    let app: NestExpressApplication<Server>;
    let db: DataSource;
    let admin: UserEntity;
    let service: Service;
    let component: ServiceComponent;
    let pkg: Package;
    const sessionId = randomUUID();
    const cookie = `__Host-staff_session=${sessionId}`;
    const verifyAccessToken = vi.fn();
    const assertCurrent = vi.fn<StaffSessionRevalidator['assertCurrent']>(
      async (manager, session) => {
        expect(manager.queryRunner?.isTransactionActive).toBe(true);
        expect(session.sessionId).toBe(sessionId);
        expect(session.account.id).toBe(admin.id);
      },
    );

    const http = () => request(app.getHttpServer());
    const servicesPath = '/v1/admin/services';
    const componentsPath = '/v1/admin/service-components';
    const packagesPath = '/v1/admin/packages';
    async function grantKey(code: string) {
      const permission = await db.manager.findOneByOrFail(PermissionEntity, {
        code,
      });
      return { roleId: admin.roleId, permissionId: permission.id };
    }

    beforeAll(async () => {
      db = await prepareAdminCustomerDatabase(database);
      await db.transaction(async (manager) => {
        await seedServiceComponents(manager);
        await seedServices(manager);
        await seedPackages(manager);
      });
      admin = await db.manager.findOneOrFail(UserEntity, {
        where: { id: directoryFixtures.admin.id },
        relations: { role: true },
      });
      service = await db.manager.findOneByOrFail(Service, {
        slug: 'full-moving',
      });
      component = await db.manager.findOneByOrFail(ServiceComponent, {
        code: 'PACKING',
      });
      pkg = await db.manager.findOneByOrFail(Package, { code: 'HOME_SMALL' });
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
      const module = await Test.createTestingModule({
        imports: [AppModule, FilePublicationFixtureModule],
      })
        .overrideModule(AdminModule)
        .useModule(CatalogReleaseFixtureModule)
        .overrideProvider(getDataSourceToken())
        .useValue(db)
        .overrideProvider(RedisService)
        .useValue({})
        .overrideProvider(CloudinaryStorageService)
        .useValue({})
        .overrideProvider(JwtVerificationService)
        .useValue({ verifyAccessToken })
        .overrideProvider(StaffSessionRevalidator)
        .useValue({ assertCurrent })
        .overrideProvider(StaffSessions)
        .useValue({
          isReleased: () => true,
          resolve: ((request) => {
            if (request.headers.cookie !== cookie)
              throw new ForbiddenException();
            return Promise.resolve({
              kind: 'staff-session',
              sessionId,
              account: admin,
            });
          }) satisfies StaffSessions['resolve'],
          assertCurrent,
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

    it('serves all three reads and audits all three effective updates with trusted fixture admission', async () => {
      expect(
        (await http().get(servicesPath).set('Cookie', cookie).expect(200)).body,
      ).toHaveLength(4);
      expect(
        (await http().get(componentsPath).set('Cookie', cookie).expect(200))
          .body,
      ).toHaveLength(7);
      expect(
        (
          await http()
            .get(packagesPath + '?isActive=false')
            .set('Cookie', cookie)
            .expect(200)
        ).body,
      ).toHaveLength(4);
      const componentGrant = await grantKey('catalog.components.update');
      const componentRoute = componentsPath + '/' + component.id;
      expect(
        await db.manager.findOneByOrFail(RolePermissionEntity, componentGrant),
      ).toMatchObject({ scope: PermissionScope.ALL });
      for (const [route, action, body] of [
        [
          servicesPath + '/' + service.id,
          'CATALOG_SERVICE_UPDATED',
          { nameEn: 'Updated service' },
        ],
        [
          componentRoute,
          'CATALOG_COMPONENT_UPDATED',
          { nameEn: 'Updated component' },
        ],
        [
          packagesPath + '/' + pkg.id,
          'CATALOG_PACKAGE_UPDATED',
          { nameEn: 'Updated package', reason: 'Private reason' },
        ],
      ] as const) {
        const forged = randomUUID();
        const response = await http()
          .patch(route)
          .set('Cookie', cookie)
          .set('X-Request-Id', forged)
          .send(body)
          .expect(200);
        expect(response.body.nameEn).toBe(body.nameEn);
        const requestId: string = response.headers['x-request-id'];
        expect(requestId).not.toBe(forged);
        expect(
          await db.manager.findBy(AuditLogEntity, { requestId }),
        ).toMatchObject([
          {
            action,
            actorId: admin.id,
            eventVersion: 1,
            eventCategory: 'BUSINESS',
            afterValue: { changedFields: ['nameEn'] },
            reasonCode: null,
          },
        ]);
      }
      expect(
        await db.manager.findOneByOrFail(ServiceComponent, {
          id: component.id,
        }),
      ).toMatchObject({ nameEn: 'Updated component' });
    });

    const operations = [
      ['get', servicesPath, 'catalog.services.read'],
      ['patch', servicesPath + '/1', 'catalog.services.update'],
      ['get', componentsPath, 'catalog.components.read'],
      ['patch', componentsPath + '/1', 'catalog.components.update'],
      ['get', packagesPath, 'catalog.packages.read'],
      ['patch', packagesPath + '/1', 'catalog.packages.update'],
    ] as const;

    it.each(operations)(
      '%s %s fails closed for production credentials and checks its exact persisted grant',
      async (verb, route, code) => {
        await http()[verb](route).expect(401);
        await http()
          [verb](route)
          .set('Authorization', 'Bearer legacy-admin')
          .set('X-Role', 'ADMIN')
          .set('X-MFA-Verified', 'true')
          .expect(403);
        await http()
          [verb](route)
          .set('Cookie', '__Host-staff_session=unrecognized')
          .expect(403);
        expect(verifyAccessToken).not.toHaveBeenCalled();
        const key = await grantKey(code);
        const grants = db.getRepository(RolePermissionEntity);
        const original = await grants.findOneByOrFail(key);
        expect(original.scope).toBe(PermissionScope.ALL);
        try {
          await grants.update(key, { scope: PermissionScope.OWN });
          await http()[verb](route).set('Cookie', cookie).expect(403);
          await grants.delete(key);
          await http()[verb](route).set('Cookie', cookie).expect(403);
        } finally {
          await grants.save(original);
        }
      },
    );

    it.each([
      ['service', 'grant'],
      ['service', 'actor'],
      ['component', 'grant'],
      ['component', 'actor'],
    ] as const)(
      'denies %s edits when the current %s changes after the HTTP guard',
      async (target, boundary) => {
        const isComponent = target === 'component';
        const id = isComponent ? component.id : service.id;
        const route = (isComponent ? componentsPath : servicesPath) + '/' + id;
        const read = () =>
          db.manager.findOneByOrFail<Service | ServiceComponent>(
            isComponent ? ServiceComponent : Service,
            { id },
          );
        const key = await grantKey(
          isComponent ? 'catalog.components.update' : 'catalog.services.update',
        );
        const original = await db.manager.findOneByOrFail(
          RolePermissionEntity,
          key,
        );
        const access = app.get(CatalogAccessService);
        const requireCurrent = access.requireCurrentAdmin.bind(access);
        const afterGuard = vi
          .spyOn(access, 'requireCurrentAdmin')
          .mockImplementationOnce(async (...args) => {
            if (boundary === 'grant')
              await db.manager.delete(RolePermissionEntity, key);
            else
              await db.manager.update(UserEntity, admin.id, {
                status: UserStatus.SUSPENDED,
              });
            return requireCurrent(...args);
          });
        try {
          const before = await read();
          const response = await http()
            .patch(route)
            .set('Cookie', cookie)
            .send({ nameEn: 'Forbidden' })
            .expect(403);
          expect(afterGuard).toHaveBeenCalledOnce();
          expect(await read()).toEqual(before);
          expect(
            await db.manager.findBy(AuditLogEntity, {
              requestId: response.headers['x-request-id'],
            }),
          ).toEqual([]);
        } finally {
          afterGuard.mockRestore();
          if (boundary === 'grant')
            await db.manager.save(RolePermissionEntity, original);
          else
            await db.manager.update(UserEntity, admin.id, {
              status: UserStatus.ACTIVE,
            });
        }
      },
    );

    it('fails the component HTTP edit and preserves the row when central Audit is unavailable', async () => {
      const id = component.id;
      const before = await db.manager.findOneByOrFail(ServiceComponent, { id });
      const nameEn = 'Will roll back ' + randomUUID();
      let pendingName: string | undefined;
      const append = vi
        .spyOn(app.get(AuditService), 'append')
        .mockImplementationOnce(async (manager, event) => {
          expect(manager.queryRunner?.isTransactionActive).toBe(true);
          expect(event.action).toBe('CATALOG_COMPONENT_UPDATED');
          pendingName = (
            await manager.findOneByOrFail(ServiceComponent, { id })
          ).nameEn;
          throw new Error('Fixture Audit failure');
        });
      try {
        const response = await http()
          .patch(componentsPath + '/' + id)
          .set('Cookie', cookie)
          .send({ nameEn })
          .expect(500);
        expect(append).toHaveBeenCalledOnce();
        expect(pendingName).toBe(nameEn);
        expect(
          await db.manager.findOneByOrFail(ServiceComponent, { id }),
        ).toEqual(before);
        expect(
          await db.manager.findBy(AuditLogEntity, {
            requestId: response.headers['x-request-id'],
          }),
        ).toEqual([]);
      } finally {
        append.mockRestore();
      }
    });

    it('keeps all four public operations and suppresses packages when their service becomes inactive', async () => {
      await http().get('/v1/services').expect(200, []);
      await http()
        .get('/v1/services/' + service.id)
        .expect(404);
      await http()
        .get('/v1/services/' + service.id + '/packages')
        .expect(404);
      await http()
        .get('/v1/packages/' + pkg.id)
        .expect(404);
      await db.manager.update(Service, service.id, { isActive: true });
      await db.manager.update(Package, pkg.id, { isActive: true });
      try {
        const index = await http().get('/v1/services').expect(200);
        expect(index.body).toMatchObject([
          { id: service.id, slug: service.slug },
        ]);
        expect(index.body[0]).not.toHaveProperty('isActive');
        const detail = await http()
          .get('/v1/services/' + service.id)
          .expect(200);
        expect(detail.body).toHaveProperty('supportedComponents');
        const packages = await http()
          .get('/v1/services/' + service.id + '/packages')
          .expect(200);
        expect(packages.body).toMatchObject([{ id: pkg.id, code: pkg.code }]);
        const item = await http()
          .get('/v1/packages/' + pkg.id)
          .expect(200);
        expect(item.body).not.toHaveProperty('imageFileId');
        await http()
          .patch(servicesPath + '/' + service.id)
          .set('Cookie', cookie)
          .send({ isActive: false })
          .expect(200);
        await http()
          .get('/v1/packages/' + pkg.id)
          .expect(404);
      } finally {
        await db.manager.update(Service, service.id, { isActive: false });
        await db.manager.update(Package, pkg.id, { isActive: false });
      }
    });

    it('serves File metadata and omits legacy covers across public and administrative Catalog routes', async () => {
      const repository = db.getRepository(FileEntity);
      async function readyFile(
        purpose: CatalogImagePurpose,
        withEvidence = false,
      ) {
        return repository.save({
          ...(withEvidence && trustedFileEvidence),
          storageKey: 'catalog/fixture-' + randomUUID(),
          mimeType: 'image/png',
          checksum: 'a'.repeat(64),
          sizeBytes: '100',
          purpose,
          status: withEvidence ? FileStatus.READY : FileStatus.PENDING,
        });
      }
      const legacyService = await readyFile(CatalogImagePurpose.SERVICE_COVER);
      const legacyPackage = await readyFile(CatalogImagePurpose.PACKAGE_COVER);
      const replacement = await readyFile(CatalogImagePurpose.PACKAGE_COVER);
      const trusted = await readyFile(CatalogImagePurpose.SERVICE_COVER, true);
      const fileRead = (fileId: string) =>
        http()
          .get('/v1/admin/files/' + fileId)
          .set('Cookie', cookie);

      signExactOriginal.mockClear();
      await http()
        .get('/v1/admin/files/' + trusted.id)
        .set('Authorization', 'Bearer fixture-file-read')
        .expect(403);
      expect(verifyAccessToken).not.toHaveBeenCalled();
      await http()
        .patch(servicesPath + '/' + service.id)
        .set('Cookie', cookie)
        .send({ imageFileId: legacyService.id })
        .expect(409);
      expect(
        await db.manager.findOneByOrFail(Service, { id: service.id }),
      ).toMatchObject({ imageFileId: null });
      await db.manager.update(Service, service.id, {
        isActive: true,
        imageFileId: legacyService.id,
      });
      await db.manager.update(Package, pkg.id, {
        isActive: true,
        imageFileId: legacyPackage.id,
      });
      try {
        const expectedView = {
          id: legacyService.id,
          status: 'PENDING',
          mimeType: 'image/png',
          sizeBytes: 100,
          purpose: CatalogImagePurpose.SERVICE_COVER,
        };
        await fileRead(legacyService.id).expect(200, {
          ...expectedView,
          processing: 'PENDING',
        });
        await repository.update(legacyService.id, {
          reconcileState: FileReconcileState.REVIEW,
          reconcileOutcomeCode: 'FIXTURE_REVIEW',
        });
        await fileRead(legacyService.id).expect(200, {
          ...expectedView,
          processing: 'REVIEW_REQUIRED',
        });
        for (const [route, recordId, list] of [
          ['/v1/services', service.id, true],
          ['/v1/services/' + service.id, service.id, false],
          ['/v1/services/' + service.id + '/packages', pkg.id, true],
          ['/v1/packages/' + pkg.id, pkg.id, false],
        ] as const) {
          const { body } = await http().get(route).expect(200);
          const record = list
            ? body.find(({ id }: { id: number }) => id === recordId)
            : body;
          expect(record).toMatchObject({ id: recordId });
          expect(record).not.toHaveProperty('imageFileId');
          expect(record).not.toHaveProperty('imageUrl');
        }
        for (const [route, recordId, fileId] of [
          [servicesPath, service.id, legacyService.id],
          [packagesPath, pkg.id, legacyPackage.id],
        ] as const) {
          const { body } = await http()
            .get(route)
            .set('Cookie', cookie)
            .expect(200);
          const record = body.find(({ id }: { id: number }) => id === recordId);
          expect(record).toMatchObject({ id: recordId, imageFileId: fileId });
          expect(record).not.toHaveProperty('imageUrl');
        }
        await http()
          .patch(packagesPath + '/' + pkg.id)
          .set('Cookie', cookie)
          .send({ imageFileId: replacement.id, reason: 'Replace cover' })
          .expect(409);
        const { body } = await http()
          .patch(packagesPath + '/' + pkg.id)
          .set('Cookie', cookie)
          .send({ imageFileId: legacyPackage.id, reason: 'Keep cover' })
          .expect(200);
        expect(body).toHaveProperty('imageFileId', legacyPackage.id);
        expect(body).not.toHaveProperty('imageUrl');
        expect(
          await db.manager.findOneByOrFail(Package, { id: pkg.id }),
        ).toMatchObject({ imageFileId: legacyPackage.id });
        expect(signExactOriginal).not.toHaveBeenCalled();
        await fileRead(trusted.id).expect(200, {
          ...expectedView,
          id: trusted.id,
          status: 'READY',
          processing: 'COMPLETE',
          viewUrl:
            'https://fixture.invalid/download?token=fixture-signature&lifetime=900',
        });
        expect(signExactOriginal).toHaveBeenCalledOnce();
      } finally {
        await db.manager.update(Service, service.id, {
          isActive: false,
          imageFileId: null,
        });
        await db.manager.update(Package, pkg.id, {
          isActive: false,
          imageFileId: null,
        });
      }
    });
  },
);
