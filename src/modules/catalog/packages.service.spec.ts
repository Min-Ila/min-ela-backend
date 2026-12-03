import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { FilesService } from '../files/services/files.service.js';
import {
  CATALOG_IMAGE_AUDIT,
  CatalogImagesService,
} from './catalog-images.service.js';
import { ServiceSlug } from './constants/service-components-by-slug.js';
import { Package, PackagePropertyCategory } from './entities/package.entity.js';
import { Service } from './entities/service.entity.js';
import { PackagesService } from './packages.service.js';
import { ServiceComponentsService } from './service-components.service.js';
import { ServicesService } from './services.service.js';

describe('PackagesService', () => {
  const requestId = 'c38d2826-ca08-4d94-8b78-43f3630b50eb';
  const authorizeFileOperation =
    vi.fn<FilesService['authorizeFileOperation']>();
  const lockReadyCatalogCover = vi.fn<FilesService['lockReadyCatalogCover']>();
  const getPublishedCoverUrl = vi.fn<FilesService['getPublishedCoverUrl']>();
  const recordImageAudit = vi.fn();
  const findPackages = vi.fn<Repository<Package>['find']>();
  const findPublicPackage = vi.fn<Repository<Package>['findOneBy']>();
  const findPackageForUpdate = vi.fn<Repository<Package>['findOne']>();
  const updatePackage = vi.fn<Repository<Package>['update']>();
  const findOwningService = vi.fn<Repository<Service>['findOneBy']>();
  const manager = {
    getRepository: vi.fn((entity: typeof Package | typeof Service) =>
      entity === Service
        ? { findOneBy: findOwningService }
        : { findOne: findPackageForUpdate, update: updatePackage },
    ),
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
    authorizeFileOperation.mockReset();
    lockReadyCatalogCover.mockReset();
    getPublishedCoverUrl.mockReset();
    recordImageAudit.mockReset();
    findPackages.mockReset();
    findPublicPackage.mockReset();
    findPackageForUpdate.mockReset();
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
            authorizeFileOperation,
            lockReadyCatalogCover,
            getPublishedCoverUrl,
          },
        },
        {
          provide: CATALOG_IMAGE_AUDIT,
          useValue: { record: recordImageAudit },
        },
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
      const actor = { userId: 'admin', mfaVerified: true };
      const write = { actor, requestId, record: vi.fn() };
      findPackageForUpdate.mockResolvedValue({ ...item, isActive: false });
      findOwningService
        .mockResolvedValueOnce({ ...service, isActive: false })
        .mockResolvedValueOnce(service);
      const patch = { isActive: true, reason: 'Publish package' };

      await expect(
        packagesService.updatePackage(item.id, patch, actor, write),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        packagesService.updatePackage(item.id, patch, actor, write),
      ).rejects.toMatchObject({ status: 503 });
      expect(updatePackage).not.toHaveBeenCalled();
      expect(write.record).not.toHaveBeenCalled();
    });
    it('requires a ready PACKAGE_COVER for attachment and audits explicit removal', async () => {
      const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
      const actor = { userId: 'admin', mfaVerified: true };
      findPackageForUpdate.mockResolvedValue({ ...item, imageFileId });
      lockReadyCatalogCover.mockRejectedValueOnce(new NotFoundException());

      await expect(
        packagesService.updatePackage(
          item.id,
          {
            imageFileId: 'another-file',
            reason: 'Replace cover',
          },
          actor,
          undefined,
          requestId,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lockReadyCatalogCover).toHaveBeenCalledExactlyOnceWith(
        manager,
        'another-file',
        CatalogImagePurpose.PACKAGE_COVER,
      );
      expect(updatePackage).not.toHaveBeenCalled();

      await packagesService.updatePackage(
        item.id,
        { imageFileId: null, reason: ' Remove cover ' },
        actor,
        undefined,
        requestId,
      );
      expect(authorizeFileOperation).toHaveBeenLastCalledWith(
        actor,
        'catalog.packages.update',
      );
      expect(updatePackage).toHaveBeenCalledExactlyOnceWith(item.id, {
        imageFileId: null,
      });
      expect(recordImageAudit).toHaveBeenCalledExactlyOnceWith(
        manager,
        expect.objectContaining({
          requestId,
          actorId: actor.userId,
          before: { imageFileId },
          after: { imageFileId: null },
          reason: 'Remove cover',
        }),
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
          packagesService.updatePackage(item.id, patch),
        ).rejects.toMatchObject({
          status: 400,
          message,
        });
        expect(updatePackage).not.toHaveBeenCalled();
      },
    );

    it('validates merged inclusions against the owning service without writing', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue({
        ...service,
        slug: ServiceSlug.BOX_RENTAL,
      });

      await expect(
        packagesService.updatePackage(item.id, { inspectionRequired: false }),
      ).rejects.toMatchObject({
        status: 400,
        message: 'The owning service does not support TRANSPORTATION',
      });
      expect(findOwningService).toHaveBeenCalledExactlyOnceWith({
        id: item.serviceId,
      });
      expect(updatePackage).not.toHaveBeenCalled();
    });

    it('rejects the entire patch when a valid commercial field changes', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue(service);

      await expect(
        packagesService.updatePackage(item.id, {
          maxAreaM2: null,
          inspectionRequired: false,
          includedBoxes: 0,
          nameEn: 'Updated name',
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(updatePackage).not.toHaveBeenCalled();
    });

    it('treats equivalent decimal strings and unchanged commercial fields as a no-op', async () => {
      findPackageForUpdate.mockResolvedValue(item);
      findOwningService.mockResolvedValue(service);

      expect(
        await packagesService.updatePackage(item.id, {
          maxAreaM2: '125',
          minRooms: null,
          includesAssembly: false,
        }),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(updatePackage).not.toHaveBeenCalled();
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

      expect(await packagesService.updatePackage(item.id, patch)).toStrictEqual(
        {
          ...expected,
          description: patch.description,
          displayOrder: 0,
          isActive: true,
        },
      );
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
    });

    it('returns the existing response without writing if the patch is unchanged', async () => {
      findPackageForUpdate.mockResolvedValue(item);

      expect(
        await packagesService.updatePackage(item.id, {
          displayOrder: item.displayOrder,
        }),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(updatePackage).not.toHaveBeenCalled();
    });

    it('returns 404 without writing if the package is missing', async () => {
      findPackageForUpdate.mockResolvedValue(null);

      await expect(
        packagesService.updatePackage(item.id, { nameEn: 'Updated package' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(updatePackage).not.toHaveBeenCalled();
    });
  });
});
