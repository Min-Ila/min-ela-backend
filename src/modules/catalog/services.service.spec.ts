import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { FileEntity } from '../files/entities/file.entity.js';
import { FilesService } from '../files/services/files.service.js';
import { CatalogImagesService } from './catalog-images.service.js';
import { ServiceComponentCode } from './constants/service-component-code.js';
import { ServiceSlug } from './constants/service-components-by-slug.js';
import { Service } from './entities/service.entity.js';
import { ServiceComponent } from './entities/service-component.entity.js';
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

describe('ServicesService', () => {
  const requireCurrentAdmin = vi.fn().mockResolvedValue(actorId);
  const lockReadyCatalogCover = vi.fn<FilesService['lockReadyCatalogCover']>();
  const getPublishedCoverUrl = vi.fn<FilesService['getPublishedCoverUrl']>();
  const recordCatalogChange = vi.fn();
  const find = vi.fn<Repository<Service>['find']>();
  const findOne = vi.fn<Repository<Service>['findOne']>();
  const transactionFindOne = vi.fn<Repository<Service>['findOne']>();
  const findCurrent = vi.fn<Repository<Service>['findOneBy']>();
  const lockOldFile = vi.fn();
  const update = vi.fn<Repository<Service>['update']>();
  const countBy = vi.fn<Repository<ServiceComponent>['countBy']>();
  const transactionManager = {
    getRepository: vi.fn((entity: unknown) =>
      entity === FileEntity
        ? { findOne: lockOldFile }
        : {
            get manager() {
              return transactionManager;
            },
            findOne: transactionFindOne,
            findOneBy: findCurrent,
            update,
            countBy,
          },
    ),
  };
  const transaction = vi.fn(
    async (work: (manager: typeof transactionManager) => Promise<unknown>) =>
      work(transactionManager),
  );
  const listComponents = vi.fn<ServiceComponentsService['listComponents']>();
  let moduleRef: TestingModule;
  let services: ServicesService;

  beforeEach(async () => {
    requireCurrentAdmin.mockReset().mockResolvedValue(actorId);
    lockReadyCatalogCover.mockReset();
    getPublishedCoverUrl.mockReset();
    recordCatalogChange.mockReset();
    find.mockReset();
    findOne.mockReset();
    transactionFindOne.mockReset();
    findCurrent.mockReset();
    lockOldFile.mockReset();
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
            lockReadyCatalogCover,
            observeReadyCatalogCover: vi.fn(),
            getPublishedCoverUrl,
          },
        },
        { provide: CatalogAccessService, useValue: { requireCurrentAdmin } },
        { provide: CATALOG_IMAGE_AUDIT, useValue: { recordCatalogChange } },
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

  it('uses the service cover purpose in public and administrative projections', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const imageUrl = 'https://example.invalid/signed-cover';
    find.mockResolvedValue([{ ...service, imageFileId }]);
    getPublishedCoverUrl.mockResolvedValue(imageUrl);
    expect(await services.listActiveServices()).toEqual([
      { ...expected, imageUrl },
    ]);
    expect(await services.listAdminServices()).toEqual([
      { ...expected, displayOrder: 10, isActive: true, imageFileId, imageUrl },
    ]);
    expect(getPublishedCoverUrl).toHaveBeenLastCalledWith(
      imageFileId,
      CatalogImagePurpose.SERVICE_COVER,
    );
  });

  it('preserves public and administrative service projections when a legacy cover is withheld', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const current = { ...service, imageFileId };
    find.mockResolvedValue([current]);
    findOne.mockResolvedValue(current);
    const components = Object.values(ServiceComponentCode).map(
      (code, index) => ({
        id: index + 1,
        code,
        nameAr: code,
        nameEn: code,
        description: code,
      }),
    );
    listComponents.mockResolvedValue(components);
    await expect(services.listActiveServices()).resolves.toStrictEqual([
      expected,
    ]);
    await expect(
      services.getActiveServiceDetail(service.id),
    ).resolves.toStrictEqual({ ...expected, supportedComponents: components });
    await expect(services.listAdminServices()).resolves.toStrictEqual([
      { ...expected, displayOrder: 10, isActive: true, imageFileId },
    ]);
  });

  it('authorizes first and locks an eligible target before Catalog while the image-write gate is closed', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    findCurrent.mockResolvedValue(service);
    transactionFindOne.mockResolvedValue(service);
    await expect(
      services.updateService(
        service.id,
        { imageFileId, nameEn: 'Mixed edit' },
        context,
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(requireCurrentAdmin).toHaveBeenCalledExactlyOnceWith(
      transactionManager,
      context.authentication,
      'catalog.services.update',
    );
    expect(requireCurrentAdmin).toHaveBeenCalledBefore(lockReadyCatalogCover);
    expect(lockReadyCatalogCover).toHaveBeenCalledExactlyOnceWith(
      transactionManager,
      imageFileId,
      CatalogImagePurpose.SERVICE_COVER,
    );
    expect(lockReadyCatalogCover).toHaveBeenCalledBefore(transactionFindOne);
    expect(update).not.toHaveBeenCalled();
    expect(recordCatalogChange).not.toHaveBeenCalled();
  });

  it('denies a new legacy READY cover before locking or changing the Catalog row', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    findCurrent.mockResolvedValue(service);
    lockReadyCatalogCover.mockRejectedValueOnce(new ConflictException());
    await expect(
      services.updateService(service.id, { imageFileId }, context),
    ).rejects.toMatchObject({ status: 409 });
    expect(requireCurrentAdmin).toHaveBeenCalledBefore(lockReadyCatalogCover);
    expect(transactionFindOne).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(recordCatalogChange).not.toHaveBeenCalled();
  });

  it('takes no domain locks when transaction authorization fails', async () => {
    requireCurrentAdmin.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      services.updateService(service.id, { imageFileId: null }, context),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(transactionManager.getRepository).not.toHaveBeenCalled();
    expect(lockReadyCatalogCover).not.toHaveBeenCalled();
  });

  it('restarts when an earlier-ranked cover lock is discovered under the Catalog lock', async () => {
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    const current = { ...service, imageFileId };
    findCurrent.mockResolvedValueOnce(service).mockResolvedValueOnce(current);
    transactionFindOne.mockResolvedValue(current);
    await expect(
      services.updateService(service.id, { imageFileId: null }, context),
    ).resolves.not.toHaveProperty('imageFileId');
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(requireCurrentAdmin).toHaveBeenCalledTimes(2);
    expect(lockOldFile).toHaveBeenCalledExactlyOnceWith({
      where: { id: imageFileId },
      lock: { mode: 'pessimistic_write' },
    });
    expect(transactionFindOne.mock.invocationCallOrder[0]).toBeLessThan(
      lockOldFile.mock.invocationCallOrder[0],
    );
    expect(transactionFindOne.mock.invocationCallOrder[1]).toBeGreaterThan(
      lockOldFile.mock.invocationCallOrder[0],
    );
    expect(update).toHaveBeenCalledExactlyOnceWith(service.id, {
      imageFileId: null,
    });
    expect(recordCatalogChange).toHaveBeenCalledTimes(1);
  });

  it('preserves an unchanged legacy cover without calling the attachment eligibility check', async () => {
    const current = {
      ...service,
      imageFileId: 'c38d2826-ca08-4d94-8b78-43f3630b50ea',
    };
    findCurrent.mockResolvedValue(current);
    transactionFindOne.mockResolvedValue(current);
    await expect(
      services.updateService(
        service.id,
        { imageFileId: current.imageFileId.toUpperCase() },
        context,
      ),
    ).resolves.toMatchObject({ imageFileId: current.imageFileId });
    expect(lockReadyCatalogCover).not.toHaveBeenCalled();
    expect(lockOldFile).toHaveBeenCalledBefore(transactionFindOne);
    expect(update).not.toHaveBeenCalled();
    expect(recordCatalogChange).not.toHaveBeenCalled();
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
    it('audits deactivation and blocks reactivation without Pricing', async () => {
      transactionFindOne
        .mockResolvedValueOnce(service)
        .mockResolvedValueOnce({ ...service, isActive: false });
      countBy.mockImplementation(async (filter) => {
        if (Array.isArray(filter) || typeof filter?.code === 'string') return 0;
        const codes: unknown = filter?.code?.value;
        return Array.isArray(codes) ? codes.length : 0;
      });

      await expect(
        services.updateService(service.id, { isActive: false }, context),
      ).resolves.toMatchObject({ isActive: false });
      expect(recordCatalogChange).toHaveBeenCalledExactlyOnceWith(
        transactionManager,
        { actorId, request: context.request },
        {
          action: 'CATALOG_SERVICE_UPDATED',
          entityType: 'service',
          entityId: String(service.id),
          afterValue: { changedFields: ['isActive'], isActive: false },
        },
      );
      expect(update).toHaveBeenCalledBefore(recordCatalogChange);
      await expect(
        services.updateService(service.id, { isActive: true }, context),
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

      expect(
        await services.updateService(service.id, patch, context),
      ).toStrictEqual({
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
      expect(recordCatalogChange).toHaveBeenCalledExactlyOnceWith(
        transactionManager,
        { actorId, request: context.request },
        {
          action: 'CATALOG_SERVICE_UPDATED',
          entityType: 'service',
          entityId: String(service.id),
          afterValue: { changedFields: ['description', 'displayOrder'] },
        },
      );
    });

    it('skips the write when values are unchanged', async () => {
      transactionFindOne.mockResolvedValue(service);

      expect(
        await services.updateService(
          service.id,
          {
            displayOrder: service.displayOrder,
          },
          context,
        ),
      ).toStrictEqual({ ...expected, displayOrder: 10, isActive: true });
      expect(update).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });

    it('propagates an Audit append failure and a transaction commit failure', async () => {
      transactionFindOne.mockResolvedValue(service);
      const patch = { nameEn: 'New name' };
      const auditFailure = new Error('Audit insert failed');
      recordCatalogChange.mockRejectedValueOnce(auditFailure);
      await expect(
        services.updateService(service.id, patch, context),
      ).rejects.toBe(auditFailure);
      const commitFailure = new Error('Commit failed');
      transaction.mockImplementationOnce(async (work) => {
        await work(transactionManager);
        throw commitFailure;
      });
      await expect(
        services.updateService(service.id, patch, context),
      ).rejects.toBe(commitFailure);
      expect(update).toHaveBeenCalledTimes(2);
      expect(recordCatalogChange).toHaveBeenCalledTimes(2);
    });

    it('returns 404 without writing when the service is missing', async () => {
      transactionFindOne.mockResolvedValue(null);

      await expect(
        services.updateService(service.id, { description: 'Updated' }, context),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
      expect(recordCatalogChange).not.toHaveBeenCalled();
    });
  });
});
