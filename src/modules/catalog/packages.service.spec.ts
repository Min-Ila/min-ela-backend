import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { FileEntity } from '../files/entities/file.entity.js';
import { FilesService } from '../files/services/files.service.js';
import { CatalogImagesService } from './catalog-images.service.js';
import { ServiceSlug } from './constants/service-components-by-slug.js';
import { Package, PackagePropertyCategory } from './entities/package.entity.js';
import { Service } from './entities/service.entity.js';
import { PackagesService } from './packages.service.js';
import { ServiceComponentsService } from './service-components.service.js';
import { ServicesService } from './services.service.js';

import { AuditCorrelation } from '../../audit/audit-event.js';
import { CATALOG_IMAGE_AUDIT } from './catalog-audit.adapter.js';
import { CatalogAccessService } from './controllers/admin-catalog.guard.js';

const actorId = '154d4824-bda0-4055-a828-5ad64116c131';
const context = {
  authentication: undefined,
  request: AuditCorrelation.fromResponse({
    getHeader: () => 'd65534a0-9a29-4321-9a60-df2355aa7870',
  }),
};

describe('PackagesService', () => {
  const requireCurrentAdmin = vi.fn().mockResolvedValue(actorId);
  const lockReadyCatalogCover = vi.fn<FilesService['lockReadyCatalogCover']>();
  const getPublishedCoverUrl = vi.fn<FilesService['getPublishedCoverUrl']>();
  const recordCatalogChange = vi.fn();
  const findPackages = vi.fn<Repository<Package>['find']>();
  const findPublicPackage = vi.fn<Repository<Package>['findOneBy']>();
  const findPackageForUpdate = vi.fn<Repository<Package>['findOne']>();
  const findCurrent = vi.fn<Repository<Package>['findOneBy']>();
  const lockOldFile = vi.fn();
  const updatePackage = vi.fn<Repository<Package>['update']>();
  const findOwningService = vi.fn<Repository<Service>['findOneBy']>();
  const manager = {
    getRepository: vi.fn((entity: unknown) => {
      if (entity === Service) return { findOneBy: findOwningService };
      if (entity === FileEntity) return { findOne: lockOldFile };
      return {
        get manager() {
          return manager;
        },
        findOne: findPackageForUpdate,
        findOneBy: findCurrent,
        update: updatePackage,
      };
    }),
  };
  const transaction = vi.fn(
    async (work: (transactionManager: typeof manager) => Promise<unknown>) =>
      work(manager),
  );
  const findService = vi.fn<Repository<Service>['findOne']>();
  const listComponents = vi.fn<ServiceComponentsService['listComponents']>();
  const timestamp = new Date('2026-01-01T00:00:00Z');
  const service: Service = {
    id: 8,
    slug: ServiceSlug.FULL_MOVING,
    nameAr: 'النقل الكامل',
    nameEn: 'Full Moving',
    description: 'Full moving service.',
    displayOrder: 10,
    imageFileId: null,
    imageFile: null,
    isActive: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  let moduleRef: TestingModule;
  let packagesService: PackagesService;

  beforeEach(async () => {
    requireCurrentAdmin.mockReset().mockResolvedValue(actorId);
    lockReadyCatalogCover.mockReset();
    getPublishedCoverUrl.mockReset();
    recordCatalogChange.mockReset();
    findPackages.mockReset();
    findPublicPackage.mockReset();
    findPackageForUpdate.mockReset();
    findCurrent.mockReset();
    lockOldFile.mockReset();
    updatePackage.mockReset();
    findOwningService.mockReset();
    manager.getRepository.mockClear();
    transaction.mockClear();
    findService.mockReset();
    listComponents.mockReset();
    moduleRef = await Test.createTestingModule({
      providers: [
        CatalogImagesService,
        {
          provide: FilesService,
          useValue: {
            lockReadyCatalogCover,
            observeReadyCatalogCover: vi.fn(),
            getPublishedCoverUrl,
          },
        },
        { provide: CatalogAccessService, useValue: { requireCurrentAdmin } },
        { provide: CATALOG_IMAGE_AUDIT, useValue: { recordCatalogChange } },
        PackagesService,
        ServicesService,
        {
          provide: getRepositoryToken(Package),
          useValue: {
            find: findPackages,
            findOneBy: findPublicPackage,
            manager: { transaction },
          },
        },
        {
          provide: getRepositoryToken(Service),
          useValue: { findOne: findService },
        },
        { provide: ServiceComponentsService, useValue: { listComponents } },
      ],
    }).compile();
    packagesService = moduleRef.get(PackagesService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  const expected = {
    id: 1,
    serviceId: service.id,
    code: 'TEST_PACKAGE',
    nameAr: 'باقة تجريبية',
    nameEn: 'Test Package',
    description: 'Package description.',
    propertyCategory: PackagePropertyCategory.HOME,
    minAreaM2: '50.25',
    maxAreaM2: '125.00',
    minRooms: null,
    maxRooms: 4,
    inspectionRequired: true,
    includedBoxes: 10,
    includedTrips: 1,
    includedRentalDays: 2,
    includesPacking: true,
    includesDisassembly: false,
    includesAssembly: false,
    includesArrangement: true,
  };
  const item: Package = {
    ...expected,
    service,
    displayOrder: 10,
    isActive: true,
    imageFileId: null,
    imageFile: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  it('queries active packages of the service in display order and preserves public values', async () => {
    findService.mockResolvedValue(service);
    findPackages.mockResolvedValue([item]);

    expect(await packagesService.listActivePackages(service.id)).toStrictEqual([
      expected,
    ]);
    expect(findPackages).toHaveBeenCalledExactlyOnceWith({
      where: { serviceId: service.id, isActive: true },
      order: { displayOrder: 'ASC', id: 'ASC' },
    });
    expect(listComponents).not.toHaveBeenCalled();
  });

  it('returns 404 when no active service matches', async () => {
    findService.mockResolvedValue(null);

    await expect(
      packagesService.listActivePackages(service.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(findService).toHaveBeenCalledExactlyOnceWith({
      where: { id: service.id, isActive: true },
    });
    expect(findPackages).not.toHaveBeenCalled();
  });

  it('returns an empty list for active services without package support', async () => {
    findService.mockResolvedValue({ ...service, slug: ServiceSlug.BOX_RENTAL });

    expect(await packagesService.listActivePackages(service.id)).toEqual([]);
    expect(findPackages).not.toHaveBeenCalled();
  });

  it('returns an empty list when Full Moving has no active packages', async () => {
    findService.mockResolvedValue(service);
    findPackages.mockResolvedValue([]);

    expect(await packagesService.listActivePackages(service.id)).toEqual([]);
  });

  it('returns package details and the eligible cover using the public projection', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const imageUrl = 'https://example.invalid/signed-cover';
    findPublicPackage.mockResolvedValue({ ...item, imageFileId });
    getPublishedCoverUrl.mockResolvedValueOnce(imageUrl);

    await expect(
      packagesService.getActivePackageDetail(item.id),
    ).resolves.toStrictEqual({
      ...expected,
      imageUrl,
    });
    expect(findPublicPackage).toHaveBeenLastCalledWith({
      id: item.id,
      isActive: true,
      service: { isActive: true, slug: ServiceSlug.FULL_MOVING },
    });
    expect(getPublishedCoverUrl).toHaveBeenCalledExactlyOnceWith(
      imageFileId,
      CatalogImagePurpose.PACKAGE_COVER,
    );
    await expect(
      packagesService.getActivePackageDetail(item.id),
    ).resolves.toStrictEqual(expected);
  });

  it('returns 404 without requesting an image when no publicly eligible package is found', async () => {
    findPublicPackage.mockResolvedValue(null);
    await expect(
      packagesService.getActivePackageDetail(item.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(getPublishedCoverUrl).not.toHaveBeenCalled();
  });

  it('preserves public and administrative package projections when a legacy cover is withheld', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    findService.mockResolvedValue(service);
    findPackages.mockResolvedValue([{ ...item, imageFileId }]);
    findPublicPackage.mockResolvedValue({ ...item, imageFileId });
    await expect(
      packagesService.listActivePackages(service.id),
    ).resolves.toStrictEqual([expected]);
    await expect(
      packagesService.getActivePackageDetail(item.id),
    ).resolves.toStrictEqual(expected);
    await expect(packagesService.listAdminPackages()).resolves.toStrictEqual([
      { ...expected, imageFileId, displayOrder: 10, isActive: true },
    ]);
  });

  it('lists all packages in admin order, including packages of an inactive service', async () => {
    const inactiveService = { ...service, id: 9, isActive: false };
    const inactivePackage: Package = {
      ...item,
      id: 2,
      serviceId: inactiveService.id,
      service: inactiveService,
      code: 'OTHER_TEST_PACKAGE',
      isActive: false,
    };
    findPackages.mockResolvedValue([item, inactivePackage]);

    expect(await packagesService.listAdminPackages()).toStrictEqual([
      { ...expected, displayOrder: 10, isActive: true },
      {
        ...expected,
        id: 2,
        serviceId: inactiveService.id,
        code: 'OTHER_TEST_PACKAGE',
        displayOrder: 10,
        isActive: false,
      },
    ]);
    expect(findPackages).toHaveBeenCalledExactlyOnceWith({
      where: {},
      order: { serviceId: 'ASC', displayOrder: 'ASC', id: 'ASC' },
    });
    expect(findService).not.toHaveBeenCalled();
  });

  it('applies both admin filters including false and returns an empty list for no matches', async () => {
    findPackages.mockResolvedValue([]);

    expect(
      await packagesService.listAdminPackages({
        serviceId: service.id,
        isActive: false,
      }),
    ).toEqual([]);
    expect(findPackages).toHaveBeenCalledExactlyOnceWith({
      where: { serviceId: service.id, isActive: false },
      order: { serviceId: 'ASC', displayOrder: 'ASC', id: 'ASC' },
    });
  });
  describe('updatePackage', () => {
    it('blocks activation when the owner is inactive and when Pricing is unavailable', async () => {
      findPackageForUpdate.mockResolvedValue({ ...item, isActive: false });
      findOwningService
        .mockResolvedValueOnce({ ...service, isActive: false })
        .mockResolvedValueOnce(service);
      const patch = { isActive: true, reason: 'Publish package' };

      await expect(
        packagesService.updatePackage(item.id, patch, context),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        packagesService.updatePackage(item.id, patch, context),
      ).rejects.toMatchObject({ status: 503 });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });
    it('requires a ready PACKAGE_COVER for attachment and audits explicit removal', async () => {
      const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
      const replacementId = '1d425854-ac11-44b3-88d0-51e183c1964e';
      findCurrent.mockResolvedValue({ ...item, imageFileId });
      findPackageForUpdate.mockResolvedValue({ ...item, imageFileId });
      lockReadyCatalogCover.mockRejectedValueOnce(new NotFoundException());

      await expect(
        packagesService.updatePackage(
          item.id,
          {
            imageFileId: replacementId,
            reason: 'Replace cover',
          },
          context,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lockReadyCatalogCover).toHaveBeenCalledExactlyOnceWith(
        manager,
        replacementId,
        CatalogImagePurpose.PACKAGE_COVER,
      );
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();

      await packagesService.updatePackage(
        item.id,
        { imageFileId: null, reason: ' Remove cover ' },
        context,
      );
      expect(requireCurrentAdmin).toHaveBeenLastCalledWith(
        manager,
        context.authentication,
        'catalog.packages.update',
      );
      expect(lockOldFile).toHaveBeenCalledBefore(findPackageForUpdate);
      expect(updatePackage).toHaveBeenCalledExactlyOnceWith(item.id, {
        imageFileId: null,
      });
      expect(recordCatalogChange).toHaveBeenCalledExactlyOnceWith(
        manager,
        { actorId, request: context.request },
        {
          action: 'CATALOG_PACKAGE_UPDATED',
          entityType: 'package',
          entityId: String(item.id),
          afterValue: { changedFields: ['imageFileId'], imageFileId: null },
        },
      );
    });
    it('allows deactivation with equivalent commercial data and omits the reason', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue(service);
      await expect(
        packagesService.updatePackage(
          item.id,
          {
            maxAreaM2: '125',
            isActive: false,
            reason: 'Private reason',
          },
          context,
        ),
      ).resolves.toMatchObject({ isActive: false });
      expect(updatePackage).toHaveBeenCalledExactlyOnceWith(item.id, {
        isActive: false,
      });
      expect(recordCatalogChange).toHaveBeenCalledExactlyOnceWith(
        manager,
        { actorId, request: context.request },
        {
          action: 'CATALOG_PACKAGE_UPDATED',
          entityType: 'package',
          entityId: String(item.id),
          afterValue: { changedFields: ['isActive'], isActive: false },
        },
      );
    });
    it.each([
      [{ minAreaM2: '125.01' }, 'minAreaM2 must not exceed maxAreaM2'],
      [{ minRooms: 5 }, 'minRooms must not exceed maxRooms'],
    ])(
      'rejects invalid merged bounds for %j without writing',
      async (patch, message) => {
        findPackageForUpdate.mockResolvedValue(item);

        await expect(
          packagesService.updatePackage(item.id, patch, context),
        ).rejects.toMatchObject({
          status: 400,
          message,
        });
        expect(updatePackage).not.toHaveBeenCalled();
        expect(recordCatalogChange).not.toHaveBeenCalled();
      },
    );

    it('validates merged inclusions against the owning service without writing', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue({
        ...service,
        slug: ServiceSlug.BOX_RENTAL,
      });

      await expect(
        packagesService.updatePackage(
          item.id,
          { inspectionRequired: false },
          context,
        ),
      ).rejects.toMatchObject({
        status: 400,
        message: 'The owning service does not support TRANSPORTATION',
      });
      expect(findOwningService).toHaveBeenCalledExactlyOnceWith({
        id: item.serviceId,
      });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });

    it('rejects the entire patch when a valid commercial field changes', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue(service);

      await expect(
        packagesService.updatePackage(
          item.id,
          {
            maxAreaM2: null,
            inspectionRequired: false,
            includedBoxes: 0,
            nameEn: 'Updated name',
          },
          context,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });

    it('treats equivalent decimal strings and unchanged commercial fields as a no-op', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue(service);

      expect(
        await packagesService.updatePackage(
          item.id,
          {
            maxAreaM2: '125',
            minRooms: null,
            includesAssembly: false,
          },
          context,
        ),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });

    it('locks the package and writes only changed display fields through the transaction repository', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      updatePackage.mockResolvedValue({
        affected: 1,
        raw: [],
        generatedMaps: [],
      });
      const patch = {
        description: 'Updated package description.',
        nameEn: item.nameEn,
        displayOrder: 0,
        code: 'ANOTHER_PACKAGE',
      };

      expect(
        await packagesService.updatePackage(item.id, patch, context),
      ).toStrictEqual({
        ...expected,
        description: patch.description,
        displayOrder: 0,
        isActive: true,
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(manager.getRepository).toHaveBeenCalledExactlyOnceWith(Package);
      expect(findPackageForUpdate).toHaveBeenCalledExactlyOnceWith({
        where: { id: item.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(updatePackage).toHaveBeenCalledExactlyOnceWith(item.id, {
        description: patch.description,
        displayOrder: 0,
      });
      expect(recordCatalogChange).toHaveBeenCalledExactlyOnceWith(
        manager,
        { actorId, request: context.request },
        {
          action: 'CATALOG_PACKAGE_UPDATED',
          entityType: 'package',
          entityId: String(item.id),
          afterValue: { changedFields: ['description', 'displayOrder'] },
        },
      );
    });

    it('returns the existing response without writing if the patch is unchanged', async () => {
      findPackageForUpdate.mockResolvedValue(item);

      expect(
        await packagesService.updatePackage(
          item.id,
          {
            displayOrder: item.displayOrder,
          },
          context,
        ),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });

    it('returns 404 without writing if the package is missing', async () => {
      findPackageForUpdate.mockResolvedValue(null);

      await expect(
        packagesService.updatePackage(
          item.id,
          { nameEn: 'Updated package' },
          context,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(updatePackage).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });
  });
});
