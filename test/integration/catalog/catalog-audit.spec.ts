import { GeographyAccessService } from '../../../project/src/geography/services/geography-access.service.js';
import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { FileWorkflow } from '../../../project/src/files/services/file-workflow.service.js';
import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { toAuditDetails } from '../../../project/src/audit/audit-read-projections.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { seedPackages } from '../../../project/src/database/seeds/packages.seed.js';
import { seedServiceComponents } from '../../../project/src/database/seeds/service-components.seed.js';
import { seedServices } from '../../../project/src/database/seeds/services.seed.js';
import { CatalogAuditAdapter } from '../../../project/src/catalog/catalog-audit.adapter.js';
import { CatalogImagesService } from '../../../project/src/catalog/catalog-images.service.js';
import {
  CatalogAccessService,
  type CatalogMutationContext,
} from '../../../project/src/catalog/controllers/admin-catalog.guard.js';
import { Package } from '../../../project/src/catalog/entities/package.entity.js';
import { ServiceComponent } from '../../../project/src/catalog/entities/service-component.entity.js';
import { Service } from '../../../project/src/catalog/entities/service.entity.js';
import { PackagesService } from '../../../project/src/catalog/packages.service.js';
import { ServiceComponentsService } from '../../../project/src/catalog/service-components.service.js';
import { ServicesService } from '../../../project/src/catalog/services.service.js';
import { CatalogImagePurpose } from '../../../project/src/files/constants/catalog-image-policy.js';
import { FileEntity } from '../../../project/src/files/entities/file.entity.js';
import { FileStatus } from '../../../project/src/files/enums/file-status.enum.js';
import type { CloudinaryStorageService } from '../../../project/src/files/services/cloudinary-storage.service.js';
import { FilesService } from '../../../project/src/files/services/files.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import { UsersService } from '../../../project/src/users/users.service.js';
import {
  testFilePublicationAuthority,
  trustedFileEvidence,
} from '../../support/file-evidence.js';
import {
  connectEmptyTestDatabase,
  fileEvidenceMigrations,
} from '../../support/postgres.js';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Catalog Audit (PostgreSQL)',
  () => {
    let db: DataSource;
    let admin: UserEntity;
    let service: Service;
    let component: ServiceComponent;
    let pkg: Package;
    let services: ServicesService;
    let components: ServiceComponentsService;
    let packages: PackagesService;
    let files: FilesService;
    const audit = new AuditService();
    const sessions = new StaffSessionRevalidator();
    const sessionId = randomUUID();

    function context(): CatalogMutationContext {
      return {
        authentication: { kind: 'staff-session', sessionId, account: admin },
        request: AuditCorrelation.fromResponse({
          getHeader: () => randomUUID(),
        }),
      };
    }

    const events = (ctx: CatalogMutationContext) =>
      db.getRepository(AuditLogEntity).findBy({ requestId: ctx.request.id });
    async function grantKey(code: string) {
      const permission = await db.manager.findOneByOrFail(PermissionEntity, {
        code,
      });
      return { roleId: admin.roleId, permissionId: permission.id };
    }

    function readyFile(
      purpose = CatalogImagePurpose.SERVICE_COVER,
      withEvidence = false,
    ) {
      return db.getRepository(FileEntity).save({
        ...(withEvidence && trustedFileEvidence),
        storageKey: 'catalog/fixture-' + randomUUID(),
        mimeType: 'image/png',
        checksum: 'a'.repeat(64),
        sizeBytes: '100',
        purpose,
        status: FileStatus.READY,
      });
    }

    beforeAll(async () => {
      db = await connectEmptyTestDatabase(
        'min_ela_catalog_audit_test',
        fileEvidenceMigrations,
      );
      expect(await db.runMigrations()).toHaveLength(23);
      await db.transaction(async (manager) => {
        await seedServiceComponents(manager);
        await seedServices(manager);
        await seedPackages(manager);
      });
      const role = await db.manager.findOneByOrFail(RoleEntity, {
        code: RoleCode.ADMIN,
      });
      const id = randomUUID();
      await db.manager.insert(UserEntity, {
        id,
        roleId: role.id,
        auth0Id: 'auth0|catalog-audit-fixture',
        email: 'catalog@example.test',
        phone: '+963940000001',
        firstName: 'Catalog',
        lastName: 'Fixture',
      });
      admin = await db.manager.findOneOrFail(UserEntity, {
        where: { id },
        relations: { role: true },
      });
      service = await db.manager.findOneByOrFail(Service, {
        slug: 'full-moving',
      });
      component = await db.manager.findOneByOrFail(ServiceComponent, {
        code: 'PACKING',
      });
      pkg = await db.manager.findOneByOrFail(Package, { code: 'HOME_SMALL' });

      const roles = new RolesService(
        db.getRepository(RoleEntity),
        db.getRepository(RolePermissionEntity),
      );
      const users = new UsersService(db.getRepository(UserEntity), audit);
      const storage = {} as CloudinaryStorageService;
      const workflow = new FileWorkflow(
        db,
        storage,
        new GeographyAccessService(users, roles, sessions),
        new IdempotencyService(),
        audit,
        {
          scan: async () => ({
            verdict: 'unavailable',
            reason: 'configuration_unavailable',
          }),
        },
      );
      files = new FilesService(
        db.getRepository(FileEntity),
        users,
        roles,
        workflow,
        testFilePublicationAuthority,
      );
      const images = new CatalogImagesService(files);
      const access = new CatalogAccessService(roles, sessions);
      const adapter = new CatalogAuditAdapter(audit);
      components = new ServiceComponentsService(
        db.getRepository(ServiceComponent),
        access,
        adapter,
      );
      services = new ServicesService(
        db.getRepository(Service),
        components,
        images,
        access,
        adapter,
      );
      packages = new PackagesService(
        db.getRepository(Package),
        services,
        images,
        access,
        adapter,
      );
    });

    beforeEach(() => {
      vi.spyOn(sessions, 'assertCurrent').mockImplementation(
        async (manager, admitted) => {
          expect(manager.queryRunner?.isTransactionActive).toBe(true);
          expect(admitted.sessionId).toBe(sessionId);
          expect(admitted.account.id).toBe(admin.id);
        },
      );
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    async function expectEvent(
      ctx: CatalogMutationContext,
      action: string,
      entityType: string,
      id: number,
      changedFields: string[],
    ) {
      const rows = await events(ctx);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action,
        entityType,
        entityId: String(id),
        actorType: WorkflowActorType.USER,
        actorId: admin.id,
        eventCategory: 'BUSINESS',
        eventVersion: 1,
        requestId: ctx.request.id,
        actorRef: null,
        purposeCode: null,
        reasonCode: null,
        beforeValue: null,
        afterValue: { changedFields },
      });
      expect(toAuditDetails(rows[0]).changes).toEqual([
        { field: 'changedFields', after: changedFields.join(',') },
      ]);
    }

    it('commits service and package edits with M02-compatible Audit rows and suppresses same-name no-ops', async () => {
      const serviceContext = context();
      const serviceName = 'Service ' + randomUUID();
      await expect(
        services.updateService(
          service.id,
          { nameEn: serviceName },
          serviceContext,
        ),
      ).resolves.toMatchObject({ nameEn: serviceName });
      expect(
        await db.manager.findOneByOrFail(Service, { id: service.id }),
      ).toMatchObject({ nameEn: serviceName });
      await expectEvent(
        serviceContext,
        'CATALOG_SERVICE_UPDATED',
        'service',
        service.id,
        ['nameEn'],
      );
      const same = context();
      await expect(
        services.updateService(service.id, { nameEn: serviceName }, same),
      ).resolves.toMatchObject({ nameEn: serviceName });
      expect(await events(same)).toEqual([]);

      const packageContext = context();
      const packageName = 'Package ' + randomUUID();
      await expect(
        packages.updatePackage(
          pkg.id,
          {
            nameEn: packageName,
            minAreaM2: pkg.minAreaM2,
            reason: 'Private fixture reason',
          },
          packageContext,
        ),
      ).resolves.toMatchObject({ nameEn: packageName });
      expect(
        await db.manager.findOneByOrFail(Package, { id: pkg.id }),
      ).toMatchObject({ nameEn: packageName });
      await expectEvent(
        packageContext,
        'CATALOG_PACKAGE_UPDATED',
        'package',
        pkg.id,
        ['nameEn'],
      );
      expect((await events(packageContext))[0].afterValue).toEqual({
        changedFields: ['nameEn'],
      });
    });

    it('commits component edits and central Audit using the persisted M04 grant', async () => {
      const key = await grantKey('catalog.components.update');
      expect(
        await db.manager.findOneByOrFail(RolePermissionEntity, key),
      ).toMatchObject({
        scope: PermissionScope.ALL,
      });
      const ctx = context();
      const patch = { nameEn: 'Packing ' + randomUUID() };
      await expect(
        components.updateComponent(component.id, patch, ctx),
      ).resolves.toMatchObject(patch);
      expect(
        await db.manager.findOneByOrFail(ServiceComponent, {
          id: component.id,
        }),
      ).toMatchObject(patch);
      expect(sessions.assertCurrent).toHaveBeenCalledOnce();
      await expectEvent(
        ctx,
        'CATALOG_COMPONENT_UPDATED',
        'service_component',
        component.id,
        ['nameEn'],
      );
    });

    it('denies a component mutation while its persisted grant is missing', async () => {
      const key = await grantKey('catalog.components.update');
      const grants = db.getRepository(RolePermissionEntity);
      const original = await grants.findOneByOrFail(key);
      const before = await db.manager.findOneByOrFail(ServiceComponent, {
        id: component.id,
      });
      const ctx = context();
      await grants.delete(key);
      try {
        await expect(
          components.updateComponent(
            component.id,
            { nameEn: 'Forbidden' },
            ctx,
          ),
        ).rejects.toMatchObject({ status: 403 });
        expect(
          await db.manager.findOneByOrFail(ServiceComponent, {
            id: component.id,
          }),
        ).toEqual(before);
        expect(await events(ctx)).toEqual([]);
        expect(sessions.assertCurrent).not.toHaveBeenCalled();
      } finally {
        await grants.insert(original);
      }
    });

    it('denies a stale session context for a suspended actor or downgraded exact grant', async () => {
      const ctx = context();
      const key = await grantKey('catalog.services.update');
      const patch = { nameEn: 'Forbidden' };
      await db.manager.update(UserEntity, admin.id, {
        status: UserStatus.SUSPENDED,
      });
      try {
        await expect(
          services.updateService(service.id, patch, ctx),
        ).rejects.toMatchObject({ status: 403 });
      } finally {
        await db.manager.update(UserEntity, admin.id, {
          status: UserStatus.ACTIVE,
        });
      }
      await db.manager.update(RolePermissionEntity, key, {
        scope: PermissionScope.OWN,
      });
      try {
        await expect(
          services.updateService(service.id, patch, ctx),
        ).rejects.toMatchObject({ status: 403 });
      } finally {
        await db.manager.update(RolePermissionEntity, key, {
          scope: PermissionScope.ALL,
        });
      }
      expect(sessions.assertCurrent).not.toHaveBeenCalled();
      expect(await events(ctx)).toEqual([]);
    });

    it.each([
      {
        entity: Service,
        action: 'CATALOG_SERVICE_UPDATED',
        entityType: 'service',
      },
      {
        entity: ServiceComponent,
        action: 'CATALOG_COMPONENT_UPDATED',
        entityType: 'service_component',
      },
    ] as const)(
      'rolls back a $entityType edit when M02 rejects its mandatory Audit insert',
      async ({ entity, action, entityType }) => {
        const ctx = context();
        const id = entity === Service ? service.id : component.id;
        const read = (manager: EntityManager) =>
          manager.findOneByOrFail<Service | ServiceComponent>(entity, { id });
        const before = await read(db.manager);
        const patch = { nameEn: 'Will roll back ' + randomUUID() };
        vi.spyOn(audit, 'append').mockImplementationOnce(
          async (manager, event) => {
            expect(manager.queryRunner?.isTransactionActive).toBe(true);
            expect((await read(manager)).nameEn).toBe(patch.nameEn);
            expect(event).toMatchObject({
              action,
              entityType,
              entityId: String(id),
            });
            await manager.insert(AuditLogEntity, {
              action,
              entityType,
              entityId: String(id),
              actorType: WorkflowActorType.USER,
              actorId: admin.id,
              eventCategory: 'BUSINESS',
              eventVersion: 1,
              requestId: 'invalid-correlation',
            });
          },
        );
        await expect(
          entity === Service
            ? services.updateService(id, patch, ctx)
            : components.updateComponent(id, patch, ctx),
        ).rejects.toMatchObject({ driverError: { code: '23514' } });
        expect(await read(db.manager)).toEqual(before);
        expect(await events(ctx)).toEqual([]);
      },
    );

    it('preserves commercial and activation gates without partially applying a display edit', async () => {
      const ctx = context();
      const before = await db.manager.findOneByOrFail(Package, { id: pkg.id });
      await expect(
        packages.updatePackage(
          pkg.id,
          { includedBoxes: before.includedBoxes + 1, nameEn: 'Forbidden' },
          ctx,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        services.updateService(service.id, { isActive: true }, ctx),
      ).rejects.toMatchObject({ status: 503 });
      await expect(
        packages.updatePackage(pkg.id, { isActive: true }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      await db.manager.update(Service, service.id, { isActive: true });
      try {
        await expect(
          packages.updatePackage(pkg.id, { isActive: true }, ctx),
        ).rejects.toMatchObject({ status: 503 });
      } finally {
        await db.manager.update(Service, service.id, { isActive: false });
      }
      expect(await db.manager.findOneByOrFail(Package, { id: pkg.id })).toEqual(
        before,
      );
      expect(await events(ctx)).toEqual([]);
    });

    it('rejects wrong-purpose files and READY-only attachment evidence', async () => {
      const ctx = context();
      const wrong = await readyFile(CatalogImagePurpose.PACKAGE_COVER);
      const ready = await readyFile();
      await expect(
        services.updateService(service.id, { imageFileId: wrong.id }, ctx),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        services.updateService(service.id, { imageFileId: ready.id }, ctx),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await db.manager.findOneByOrFail(Service, { id: service.id }),
      ).toMatchObject({ imageFileId: null });
      expect(await events(ctx)).toEqual([]);
    });

    it('projects trusted File evidence while keeping a legacy READY File and its association private', async () => {
      const legacy = await readyFile();
      const trusted = await readyFile(CatalogImagePurpose.SERVICE_COVER, true);
      const actor = { userId: admin.id, mfaVerified: true };
      const expected = {
        mimeType: 'image/png',
        sizeBytes: 100,
        purpose: legacy.purpose,
        status: FileStatus.READY,
      };
      await expect(files.getAdminFileView(legacy.id, actor)).resolves.toEqual({
        ...expected,
        id: legacy.id,
        processing: 'PENDING',
      });
      await expect(files.getAdminFileView(trusted.id, actor)).resolves.toEqual({
        ...expected,
        id: trusted.id,
        processing: 'COMPLETE',
        viewUrl:
          'https://fixture.invalid/download?token=fixture-signature&lifetime=900',
      });
      await db.manager.update(Service, service.id, { imageFileId: legacy.id });
      try {
        const projected = (await services.listAdminServices()).find(
          ({ id }) => id === service.id,
        );
        expect(projected).toHaveProperty('imageFileId', legacy.id);
        expect(projected).not.toHaveProperty('imageUrl');
        const replacement = await readyFile();
        await expect(
          services.updateService(
            service.id,
            { imageFileId: replacement.id },
            context(),
          ),
        ).rejects.toMatchObject({ status: 409 });
        expect(
          await db.manager.findOneByOrFail(Service, { id: service.id }),
        ).toMatchObject({ imageFileId: legacy.id });
      } finally {
        await db.manager.update(Service, service.id, { imageFileId: null });
      }
    });

    it('holds File before a blocked Catalog row and keeps concurrent deletion compatible', async () => {
      const ready = await readyFile(CatalogImagePurpose.SERVICE_COVER, true);
      const ctx = context();
      const observe = testFilePublicationAuthority.getCurrentOriginal.bind(
        testFilePublicationAuthority,
      );
      const observeUnlocked = vi
        .spyOn(testFilePublicationAuthority, 'getCurrentOriginal')
        .mockImplementation(async (storageKey) => {
          await db.transaction((manager) =>
            manager.findOneOrFail(FileEntity, {
              where: { storageKey },
              lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
            }),
          );
          return observe(storageKey);
        });
      const gotFile = vi.fn();
      const lockReady = files.lockReadyCatalogCover.bind(files);
      vi.spyOn(files, 'lockReadyCatalogCover').mockImplementation(
        async (...args) => {
          await lockReady(...args);
          gotFile();
        },
      );
      const blocker = db.createQueryRunner();
      await blocker.startTransaction();
      let attachment: Promise<unknown> | undefined;
      let deletion: Promise<void> | undefined;
      try {
        await blocker.manager.findOneOrFail(Service, {
          where: { id: service.id },
          lock: { mode: 'pessimistic_write' },
        });
        attachment = services
          .updateService(service.id, { imageFileId: ready.id }, ctx)
          .catch((error: unknown) => error);
        await vi.waitFor(() => expect(gotFile).toHaveBeenCalledOnce(), {
          timeout: 5_000,
        });
        expect(observeUnlocked).toHaveBeenCalledBefore(gotFile);
        expect(sessions.assertCurrent).toHaveBeenCalledBefore(gotFile);
        await expect(
          db.transaction((manager) =>
            manager.findOneOrFail(FileEntity, {
              where: { id: ready.id },
              lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
            }),
          ),
        ).rejects.toMatchObject({ driverError: { code: '55P03' } });
        deletion = files.deleteCatalogImage(
          ready.id,
          'After pending attachment',
          context(),
        );
        // Attach a rejection handler while the blocker is held; the assertion follows its release.
        void deletion.catch(() => undefined);
      } finally {
        await blocker.rollbackTransaction();
        await blocker.release();
        await Promise.allSettled([attachment, deletion]);
      }
      expect(await attachment).toMatchObject({ imageFileId: ready.id });
      await expect(deletion).rejects.toMatchObject({ status: 409 });
      expect(
        await db.manager.findOneByOrFail(FileEntity, { id: ready.id }),
      ).toMatchObject({ status: FileStatus.READY });
      expect(
        await db.manager.findOneByOrFail(Service, { id: service.id }),
      ).toMatchObject({ imageFileId: ready.id });
      const rows = await events(ctx);
      expect(rows).toMatchObject([
        {
          action: 'CATALOG_SERVICE_UPDATED',
          entityId: String(service.id),
          actorId: admin.id,
          afterValue: { changedFields: ['imageFileId'], imageFileId: ready.id },
        },
      ]);
      await db.manager.update(Service, service.id, { imageFileId: null });
    });

    it('keeps an existing reference safe from deletion and audits explicit detachment', async () => {
      const ready = await readyFile(CatalogImagePurpose.PACKAGE_COVER);
      const ctx = context();
      await db.manager.update(Package, pkg.id, { imageFileId: ready.id });
      await expect(
        files.deleteCatalogImage(ready.id, 'Referenced', context()),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        packages.updatePackage(
          pkg.id,
          { imageFileId: ready.id, reason: 'Same cover' },
          ctx,
        ),
      ).resolves.toMatchObject({ imageFileId: ready.id });
      expect(await events(ctx)).toEqual([]);
      await expect(
        packages.updatePackage(
          pkg.id,
          { imageFileId: null, reason: 'Retire cover' },
          ctx,
        ),
      ).resolves.not.toHaveProperty('imageFileId');
      await files.deleteCatalogImage(ready.id, 'Detached', context());
      const rows = await events(ctx);
      expect(rows).toHaveLength(1);
      expect(toAuditDetails(rows[0]).changes).toEqual([
        { field: 'changedFields', after: 'imageFileId' },
        { field: 'imageFileId', after: null },
      ]);
    });
  },
);
