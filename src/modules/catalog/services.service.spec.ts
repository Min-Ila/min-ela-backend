import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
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
import { ServiceComponentCode } from './constants/service-component-code.js';
import { ServiceSlug } from './constants/service-components-by-slug.js';
import { Service } from './entities/service.entity.js';
import { ServiceComponent } from './entities/service-component.entity.js';
import { ServiceComponentsService } from './service-components.service.js';
import { ServicesService } from './services.service.js';

describe('ServicesService', () => {
  const requestId = 'c38d2826-ca08-4d94-8b78-43f3630b50eb';
  const authorizeFileOperation =
    vi.fn<FilesService['authorizeFileOperation']>();
  const lockReadyCatalogCover = vi.fn<FilesService['lockReadyCatalogCover']>();
  const getPublishedCoverUrl = vi.fn<FilesService['getPublishedCoverUrl']>();
  const recordImageAudit = vi.fn();
  const find = vi.fn<Repository<Service>['find']>();
  const findOne = vi.fn<Repository<Service>['findOne']>();
  const transactionFindOne = vi.fn<Repository<Service>['findOne']>();
  const update = vi.fn<Repository<Service>['update']>();
  const countBy = vi.fn<Repository<ServiceComponent>['countBy']>();
  const transactionManager = {
    getRepository: vi.fn(() => ({
      findOne: transactionFindOne,
      update,
      countBy,
    })),
  };
  const transaction = vi.fn(
    async (work: (manager: typeof transactionManager) => Promise<unknown>) =>
      work(transactionManager),
  );
  const listComponents = vi.fn<ServiceComponentsService['listComponents']>();
  let moduleRef: TestingModule;
  let services: ServicesService;

  beforeEach(async () => {
    authorizeFileOperation.mockReset();
    lockReadyCatalogCover.mockReset();
    getPublishedCoverUrl.mockReset();
    recordImageAudit.mockReset();
    find.mockReset();
    findOne.mockReset();
    transactionFindOne.mockReset();
    update.mockReset();
    countBy.mockReset();
    transactionManager.getRepository.mockClear();
    transaction.mockClear();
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
        ServicesService,
        {
          provide: getRepositoryToken(Service),
          useValue: { find, findOne, manager: { transaction } },
        },
        { provide: ServiceComponentsService, useValue: { listComponents } },
      ],
    }).compile();
    services = moduleRef.get(ServicesService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  const expected = {
    id: 1,
    slug: 'full-moving',
    nameAr: 'النقل الكامل',
    nameEn: 'Full Moving',
    description: 'Full moving service.',
  };
  const service: Service = {
    ...expected,
    displayOrder: 10,
    isActive: true,
    imageFileId: null,
    imageFile: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };
  it('queries active services in display order and returns only public fields', async () => {
    find.mockResolvedValue([service]);
    expect(await services.listActiveServices()).toStrictEqual([expected]);
    expect(find).toHaveBeenCalledExactlyOnceWith({
      where: { isActive: true },
      order: { displayOrder: 'ASC', id: 'ASC' },
    });
  });

  it('delivers an active service cover publicly and requires the catalog grant for admin delivery', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const imageUrl = 'https://example.invalid/signed-cover';
    const actor = { userId: 'admin', mfaVerified: true };
    find.mockResolvedValue([{ ...service, imageFileId }]);
    getPublishedCoverUrl.mockResolvedValue(imageUrl);

    expect(await services.listActiveServices()).toEqual([
      { ...expected, imageUrl },
    ]);
    expect(authorizeFileOperation).not.toHaveBeenCalled();
    const [withoutActor] = await services.listAdminServices();
    expect(withoutActor).toMatchObject({ imageFileId });
    expect(withoutActor).not.toHaveProperty('imageUrl');
    expect(await services.listAdminServices(actor)).toEqual([
      { ...withoutActor, imageUrl },
    ]);
    expect(authorizeFileOperation).toHaveBeenCalledExactlyOnceWith(
      actor,
      'catalog.services.read',
    );
    expect(getPublishedCoverUrl).toHaveBeenLastCalledWith(
      imageFileId,
      CatalogImagePurpose.SERVICE_COVER,
    );
  });

  it('locks the replacement first and audits the image update in the same transaction', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const actor = { userId: 'admin', mfaVerified: true };
    transactionFindOne.mockResolvedValue({
      ...service,
      imageFileId: 'old-file',
    });
    await expect(
      services.updateService(service.id, { imageFileId }, actor, undefined, requestId),
    ).resolves.toMatchObject({ imageFileId });
    expect(authorizeFileOperation).toHaveBeenCalledExactlyOnceWith(
      actor,
      'catalog.services.update',
    );
    expect(lockReadyCatalogCover).toHaveBeenCalledExactlyOnceWith(
      transactionManager,
      imageFileId,
      CatalogImagePurpose.SERVICE_COVER,
    );
    expect(lockReadyCatalogCover).toHaveBeenCalledBefore(transactionFindOne);
    expect(recordImageAudit).toHaveBeenCalledWith(
      transactionManager,
      expect.objectContaining({
        requestId,
        actorId: actor.userId,
        before: { imageFileId: 'old-file' },
        after: { imageFileId },
      }),
    );
    expect(update).toHaveBeenCalledExactlyOnceWith(service.id, { imageFileId });
  });

  it('fails closed without the central image audit provider', async () => {
    const images = new CatalogImagesService(moduleRef.get(FilesService));
    const actor = { userId: 'admin', mfaVerified: true };
    await expect(
      images.authorizeEdit(CatalogImagePurpose.SERVICE_COVER, actor),
    ).rejects.toMatchObject({ status: 503 });
    expect(lockReadyCatalogCover).not.toHaveBeenCalled();
  });

  it('lists active and inactive services in display order with admin fields', async () => {
    const inactivePublicResponse = {
      id: 2,
      slug: ServiceSlug.FURNITURE_MOVING,
      nameAr: 'نقل الأثاث',
      nameEn: 'Furniture Moving',
      description: 'Furniture moving service.',
    };
    const inactiveService: Service = {
      ...service,
      ...inactivePublicResponse,
      isActive: false,
    };
    find.mockResolvedValue([service, inactiveService]);

    expect(await services.listAdminServices()).toStrictEqual([
      { ...expected, displayOrder: 10, isActive: true },
      { ...inactivePublicResponse, displayOrder: 10, isActive: false },
    ]);
    expect(find).toHaveBeenCalledExactlyOnceWith({
      order: { displayOrder: 'ASC', id: 'ASC' },
    });
  });

  it('returns only supported component metadata in the public service detail', async () => {
    const slug = ServiceSlug.BOX_RENTAL_MOVING;
    findOne.mockResolvedValue({ ...service, slug });
    const component = {
      id: 1,
      code: ServiceComponentCode.BOX_RENTAL,
      nameAr: 'استئجار الصناديق',
      nameEn: 'Box Rental',
      description: 'Box rental capability.',
    };
    const components = [
      { ...component, id: 2, code: ServiceComponentCode.ASSEMBLY },
      component,
      { ...component, id: 3, code: ServiceComponentCode.PACKING },
      { ...component, id: 4, code: ServiceComponentCode.TEMPORARY_STORAGE },
      { ...component, id: 5, code: ServiceComponentCode.TRANSPORTATION },
    ];
    listComponents.mockResolvedValue(components);

    await expect(
      services.getActiveServiceDetail(service.id),
    ).resolves.toStrictEqual({
      ...expected,
      slug,
      supportedComponents: components.slice(1),
    });
    expect(findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: service.id, isActive: true },
    });
  });

  it('returns 404 when no active service matches', async () => {
    findOne.mockResolvedValue(null);

    await expect(
      services.getActiveServiceDetail(service.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(listComponents).not.toHaveBeenCalled();
  });

  it('reports an invalid catalog when the service slug is unknown', async () => {
    findOne.mockResolvedValue({ ...service, slug: 'unknown-service' });

    await expect(
      services.getActiveServiceDetail(service.id),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(listComponents).not.toHaveBeenCalled();
  });

  it('reports an invalid catalog when supported components are missing', async () => {
    findOne.mockResolvedValue(service);
    listComponents.mockResolvedValue([]);

    await expect(
      services.getActiveServiceDetail(service.id),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  describe('updateService', () => {
    it('rejects the transaction and leaves the service untouched if audit fails', async () => {
      const actor = { userId: 'admin', mfaVerified: true };
      const failure = new Error('Audit insert failed');
      const record = vi.fn().mockRejectedValue(failure);
      transactionFindOne.mockResolvedValue(service);

      await expect(
        services.updateService(service.id, { nameEn: 'New name' }, actor, {
          actor,
          requestId,
          record,
        }),
      ).rejects.toBe(failure);
      expect(transaction).toHaveBeenCalledOnce();
      expect(record).toHaveBeenCalledExactlyOnceWith(transactionManager, {
        entity: 'service',
        entityId: service.id,
        actorId: actor.userId,
        requestId,
        before: { nameEn: service.nameEn },
        after: { nameEn: 'New name' },
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('audits deactivation and blocks reactivation without Pricing', async () => {
      const actor = { userId: 'admin', mfaVerified: true };
      const record = vi.fn();
      transactionFindOne
        .mockResolvedValueOnce(service)
        .mockResolvedValueOnce({ ...service, isActive: false });
      countBy.mockImplementation(async (filter) => {
        if (Array.isArray(filter) || typeof filter?.code === 'string') return 0;
        const codes: unknown = filter?.code?.value;
        return Array.isArray(codes) ? codes.length : 0;
      });

      await expect(
        services.updateService(service.id, { isActive: false }, actor, {
          actor,
          requestId,
          record,
        }),
      ).resolves.toMatchObject({ isActive: false });
      expect(record).toHaveBeenCalledWith(transactionManager, {
        entity: 'service',
        entityId: service.id,
        actorId: actor.userId,
        requestId,
        before: { isActive: true },
        after: { isActive: false },
      });
      expect(record).toHaveBeenCalledBefore(update);
      await expect(
        services.updateService(service.id, { isActive: true }, actor, {
          actor,
          requestId,
          record,
        }),
      ).rejects.toMatchObject({ status: 503 });
      expect(update).toHaveBeenCalledExactlyOnceWith(service.id, {
        isActive: false,
      });
    });
    it('locks the service and writes only changed fields through the transaction repository', async () => {
      transactionFindOne.mockResolvedValue(service);
      update.mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] });
      const patch = {
        nameEn: service.nameEn,
        description: 'Updated description.',
        displayOrder: 0,
        slug: 'another-service',
      };

      expect(await services.updateService(service.id, patch)).toStrictEqual({
        ...expected,
        description: patch.description,
        displayOrder: 0,
        isActive: true,
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transactionManager.getRepository).toHaveBeenCalledExactlyOnceWith(
        Service,
      );
      expect(transactionFindOne).toHaveBeenCalledExactlyOnceWith({
        where: { id: service.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(findOne).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledExactlyOnceWith(service.id, {
        description: patch.description,
        displayOrder: 0,
      });
    });

    it('skips the write when values are unchanged', async () => {
      transactionFindOne.mockResolvedValue(service);

      expect(
        await services.updateService(service.id, {
          displayOrder: service.displayOrder,
        }),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(update).not.toHaveBeenCalled();
    });

    it('returns 404 without writing when the service is missing', async () => {
      transactionFindOne.mockResolvedValue(null);

      await expect(
        services.updateService(service.id, { description: 'Updated' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
