import { createHash } from 'node:crypto';

import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import sharp from 'sharp';
import { DataSource, IsNull } from 'typeorm';
import type { Repository } from 'typeorm';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import { UsersService } from '../../../users/users.service.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileStatus } from '../enums/file-status.enum.js';
import { CATALOG_IMAGE_SCANNER } from './catalog-image-scanner.js';
import type { CatalogImageScanner } from './catalog-image-scanner.js';
import { CloudinaryStorageService } from './cloudinary-storage.service.js';
import { FilesService } from './files.service.js';

describe('FilesService', () => {
  const uploaderId = 'c890601c-d4b7-4515-bf29-bc0a92765664';
  const insert = vi.fn<Repository<FileEntity>['insert']>();
  const update = vi.fn<Repository<FileEntity>['update']>();
  const findFile = vi.fn<Repository<FileEntity>['findOneBy']>();
  const findLockedFile = vi.fn<Repository<FileEntity>['findOne']>();
  const findActor = vi.fn<UsersService['findById']>();
  const getScope = vi.fn<RolesService['getPermissionScope']>();
  const signDelivery =
    vi.fn<CloudinaryStorageService['createAuthenticatedImageUrl']>();
  const transactionManager = {
    getRepository: vi.fn(() => ({ findOne: findLockedFile, update })),
    query:
      vi.fn<
        (
          sql: string,
          parameters: unknown[],
        ) => Promise<{ referenced: boolean }[]>
      >(),
  };
  const transaction = vi.fn(
    async (
      _isolation: 'READ COMMITTED',
      work: (manager: typeof transactionManager) => Promise<void>,
    ) => work(transactionManager),
  );
  const scan = vi.fn<CatalogImageScanner['scan']>();
  const upload = vi.fn<CloudinaryStorageService['uploadAuthenticatedImage']>();
  const download =
    vi.fn<CloudinaryStorageService['downloadAuthenticatedOriginal']>();
  let buffer: Buffer;
  let input: Parameters<FilesService['uploadCatalogImage']>[1];
  let moduleRef: TestingModule;
  let service: FilesService;

  beforeAll(async () => {
    buffer = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#366a93' },
    })
      .png()
      .toBuffer();
    input = {
      mimeType: 'image/png',
      sizeBytes: buffer.length,
      purpose: CatalogImagePurpose.SERVICE_COVER,
    };
  });

  function createModule(scanner?: CatalogImageScanner): Promise<TestingModule> {
    return Test.createTestingModule({
      providers: [
        FilesService,
        {
          provide: getRepositoryToken(FileEntity),
          useValue: {
            insert,
            update,
            findOneBy: findFile,
            manager: { transaction },
          },
        },
        {
          provide: CloudinaryStorageService,
          useValue: {
            uploadAuthenticatedImage: upload,
            downloadAuthenticatedOriginal: download,
            createAuthenticatedImageUrl: signDelivery,
          },
        },
        { provide: UsersService, useValue: { findById: findActor } },
        { provide: RolesService, useValue: { getPermissionScope: getScope } },
        ...(scanner
          ? [{ provide: CATALOG_IMAGE_SCANNER, useValue: scanner }]
          : []),
      ],
    }).compile();
  }

  beforeEach(async () => {
    insert
      .mockReset()
      .mockResolvedValue({ identifiers: [], generatedMaps: [], raw: [] });
    update
      .mockReset()
      .mockResolvedValue({ affected: 1, generatedMaps: [], raw: [] });
    findFile.mockReset();
    findLockedFile.mockReset();
    findActor.mockReset();
    getScope.mockReset();
    signDelivery.mockReset();
    transaction.mockClear();
    transactionManager.getRepository.mockClear();
    transactionManager.query.mockReset();
    scan.mockReset();
    upload.mockReset().mockResolvedValue(undefined);
    download.mockReset().mockResolvedValue(buffer);
    moduleRef = await createModule({ scan });
    service = moduleRef.get(FilesService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('reserves a pending record before upload and records only uploadedAt after confirmation', async () => {
    upload.mockImplementationOnce(async () => {
      expect(insert).toHaveBeenCalledTimes(1);
      expect(update).not.toHaveBeenCalled();
    });

    const result = await service.uploadCatalogImage(buffer, input, uploaderId);
    const { fileId } = result;
    expect(result).toStrictEqual({
      fileId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
    });
    const storageKey = `catalog/${fileId}`;
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      id: fileId,
      uploadedBy: uploaderId,
      storageKey,
      mimeType: 'image/png',
      sizeBytes: String(buffer.length),
      checksum: createHash('sha256').update(buffer).digest('hex'),
      purpose: CatalogImagePurpose.SERVICE_COVER,
      status: FileStatus.PENDING,
      uploadedAt: null,
    });
    expect(upload).toHaveBeenCalledExactlyOnceWith(storageKey, buffer);
    expect(upload.mock.calls[0][1]).toBe(buffer);
    expect(update).toHaveBeenCalledExactlyOnceWith(
      { id: fileId, status: FileStatus.PENDING, uploadedAt: IsNull() },
      { uploadedAt: expect.any(Date) },
    );
  });

  it('rejects invalid metadata or purpose before persisting or uploading', async () => {
    await expect(
      service.uploadCatalogImage(
        buffer,
        {
          ...input,
          checksum: '0'.repeat(64),
        },
        uploaderId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.uploadCatalogImage(
        buffer,
        {
          ...input,
          purpose: 'UNSUPPORTED' as CatalogImagePurpose,
        },
        uploaderId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(insert).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('does not contact Cloudinary when reserving the pending record fails', async () => {
    insert.mockRejectedValueOnce(new Error('raw database diagnostic'));

    await expect(
      service.uploadCatalogImage(buffer, input, uploaderId),
    ).rejects.toMatchObject({
      status: 503,
      message: 'File upload could not be started',
    });
    expect(upload).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the recorded upload key and leaves uploadedAt unset after an ambiguous upload', async () => {
    upload.mockRejectedValueOnce(new ServiceUnavailableException());

    await expect(
      service.uploadCatalogImage(buffer, input, uploaderId),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        storageKey: upload.mock.calls[0][0],
        status: FileStatus.PENDING,
        uploadedAt: null,
      }),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['write failed', 'row no longer matches'] as const)(
    'does not return a fileId after Cloudinary succeeds but database confirmation fails: %s',
    async (outcome) => {
      if (outcome === 'write failed') {
        update.mockRejectedValueOnce(new Error('raw database diagnostic'));
      } else {
        update.mockResolvedValueOnce({
          affected: 0,
          generatedMaps: [],
          raw: [],
        });
      }

      await expect(
        service.uploadCatalogImage(buffer, input, uploaderId),
      ).rejects.toMatchObject({
        status: 503,
        message: 'File upload could not be confirmed',
      });
      expect(insert).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(1);
    },
  );
  describe('verifyStoredOriginal', () => {
    let file: Parameters<FilesService['verifyStoredOriginal']>[0];

    beforeEach(() => {
      file = {
        storageKey: 'catalog/test-id',
        mimeType: 'image/png',
        sizeBytes: String(buffer.length),
        checksum: createHash('sha256').update(buffer).digest('hex'),
      };
    });

    afterEach(() => {
      expect(insert).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
    });

    it('verifies the protected original against the stored metadata', async () => {
      await expect(service.verifyStoredOriginal(file)).resolves.toBe(buffer);
      expect(download).toHaveBeenCalledExactlyOnceWith(file.storageKey);
    });

    it.each([
      ['MIME type', { mimeType: 'image/jpeg' }],
      ['size', { sizeBytes: '1' }],
      ['checksum', { checksum: '0'.repeat(64) }],
    ] as const)(
      'rejects a stored %s mismatch as an integrity failure',
      async (_label, mismatch) => {
        await expect(
          service.verifyStoredOriginal({ ...file, ...mismatch }),
        ).rejects.toMatchObject({
          status: 422,
          message: 'Stored image failed integrity verification',
        });
      },
    );

    it('rejects a corrupt original even if size and checksum match the record', async () => {
      const corrupt = buffer.subarray(0, buffer.length - 1);
      download.mockResolvedValue(corrupt);

      await expect(
        service.verifyStoredOriginal({
          ...file,
          sizeBytes: String(corrupt.length),
          checksum: createHash('sha256').update(corrupt).digest('hex'),
        }),
      ).rejects.toMatchObject({ status: 422 });
    });

    it.each([
      ['missing original', new NotFoundException(), 404],
      ['oversized original', new PayloadTooLargeException(), 422],
      ['temporary storage failure', new ServiceUnavailableException(), 503],
    ] as const)('classifies a %s as %s', async (_label, error, status) => {
      download.mockRejectedValueOnce(error);
      await expect(service.verifyStoredOriginal(file)).rejects.toMatchObject({
        status,
      });
    });
  });
  describe('finalizeCatalogImage', () => {
    const fileId = '510bde22-d538-4179-b5e3-965d467e1154';
    let file: FileEntity;

    beforeEach(() => {
      file = {
        id: fileId,
        uploadedBy: uploaderId,
        uploader: null,
        storageKey: `catalog/${fileId}`,
        mimeType: 'image/png',
        sizeBytes: String(buffer.length),
        checksum: createHash('sha256').update(buffer).digest('hex'),
        purpose: CatalogImagePurpose.SERVICE_COVER,
        status: FileStatus.PENDING,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        uploadedAt: new Date('2026-01-01T00:01:00Z'),
        deletedAt: null,
      };
      findFile.mockResolvedValue(file);
    });

    it.each([
      ['clean', FileStatus.READY],
      ['infected', FileStatus.REJECTED],
    ] as const)(
      'conditionally applies a %s verdict to the exact verified original',
      async (verdict, status) => {
        scan.mockResolvedValue(verdict);

        await expect(
          service.finalizeCatalogImage(fileId),
        ).resolves.toStrictEqual({
          id: fileId,
          status,
          mimeType: file.mimeType,
          sizeBytes: buffer.length,
          purpose: file.purpose,
        });
        expect(scan).toHaveBeenCalledOnce();
        expect(scan.mock.calls[0][0]).toBe(buffer);
        expect(update).toHaveBeenCalledExactlyOnceWith(
          {
            id: fileId,
            status: FileStatus.PENDING,
            uploadedAt: file.uploadedAt,
            storageKey: file.storageKey,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            checksum: file.checksum,
            purpose: file.purpose,
          },
          { status },
        );
      },
    );

    it('rejects a permanently invalid original without scanning', async () => {
      findFile.mockResolvedValue({ ...file, checksum: '0'.repeat(64) });

      await expect(service.finalizeCatalogImage(fileId)).resolves.toMatchObject(
        {
          status: FileStatus.REJECTED,
        },
      );
      expect(scan).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: FileStatus.PENDING }),
        { status: FileStatus.REJECTED },
      );
    });

    it('leaves the file pending when there is no scanner or the scanner fails', async () => {
      const noScanner = await createModule();
      try {
        await expect(
          noScanner.get(FilesService).finalizeCatalogImage(fileId),
        ).rejects.toMatchObject({
          status: 503,
          message: 'File security scan is unavailable',
        });
      } finally {
        await noScanner.close();
      }

      scan.mockRejectedValue(new Error('raw scanner diagnostic'));
      await expect(service.finalizeCatalogImage(fileId)).rejects.toMatchObject({
        status: 503,
        message: 'File security scan is unavailable',
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('leaves the file pending when storage is temporarily unavailable', async () => {
      download.mockRejectedValue(new ServiceUnavailableException());

      await expect(service.finalizeCatalogImage(fileId)).rejects.toMatchObject({
        status: 503,
      });
      expect(scan).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it.each([FileStatus.READY, FileStatus.REJECTED])(
      'returns an existing %s result without revalidating or writing',
      async (status) => {
        findFile.mockResolvedValue({ ...file, status });
        await expect(
          service.finalizeCatalogImage(fileId),
        ).resolves.toMatchObject({ status });
        expect(download).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      },
    );

    it('returns the saved outcome when another finalization wins the conditional update', async () => {
      scan.mockResolvedValue('clean');
      update.mockResolvedValue({ affected: 0, generatedMaps: [], raw: [] });
      findFile.mockResolvedValueOnce(file).mockResolvedValueOnce({
        ...file,
        status: FileStatus.REJECTED,
      });

      await expect(service.finalizeCatalogImage(fileId)).resolves.toMatchObject(
        {
          status: FileStatus.REJECTED,
        },
      );
      expect(update).toHaveBeenCalledTimes(1);
      expect(findFile).toHaveBeenCalledTimes(2);
    });
  });
  describe('catalog image access and deletion', () => {
    const fileId = '510bde22-d538-4179-b5e3-965d467e1154';
    const actor = { userId: uploaderId, mfaVerified: true };
    let file: FileEntity;

    beforeEach(() => {
      const date = new Date('2026-01-01T00:00:00Z');
      file = {
        id: fileId,
        uploadedBy: uploaderId,
        uploader: null,
        storageKey: `catalog/${fileId}`,
        mimeType: 'image/png',
        sizeBytes: String(buffer.length),
        checksum: createHash('sha256').update(buffer).digest('hex'),
        purpose: CatalogImagePurpose.SERVICE_COVER,
        status: FileStatus.READY,
        createdAt: date,
        uploadedAt: date,
        deletedAt: null,
      };
      findActor.mockResolvedValue({
        id: uploaderId,
        auth0Id: 'test-identity',
        email: 'admin@example.invalid',
        phone: '+12025550100',
        firstName: 'Test',
        lastName: 'Admin',
        status: UserStatus.ACTIVE,
        roleId: 1,
        role: { id: 1, code: RoleCode.ADMIN, name: 'Admin' },
        createdAt: date,
        updatedAt: date,
      });
      getScope.mockResolvedValue(PermissionScope.ALL);
      findFile.mockResolvedValue(file);
      findLockedFile.mockResolvedValue(file);
    });

    it('returns safe metadata and grants READY access for the matching purpose and admin scope', async () => {
      const viewUrl =
        'https://api.cloudinary.com/v1_1/test/asset/download?asset_id=opaque-test-id';
      signDelivery.mockResolvedValue(viewUrl);
      const expected = {
        id: fileId,
        status: FileStatus.READY,
        mimeType: file.mimeType,
        sizeBytes: buffer.length,
        purpose: file.purpose,
      };

      await expect(
        service.getFileMetadata(fileId, actor),
      ).resolves.toStrictEqual(expected);
      expect(signDelivery).not.toHaveBeenCalled();
      await expect(
        service.getCatalogImageAccess(
          fileId,
          CatalogImagePurpose.SERVICE_COVER,
          actor,
        ),
      ).resolves.toStrictEqual({ ...expected, viewUrl });
      expect(getScope).toHaveBeenLastCalledWith(
        1,
        PermissionRegistry.FILES_READ.code,
      );
      expect(signDelivery).toHaveBeenCalledExactlyOnceWith(file.storageKey);
    });

    it('locks the exact file and rejects a pending or mismatched cover', async () => {
      const { manager } = new DataSource({ type: 'postgres' });
      const findCover = vi.spyOn(manager.getRepository(FileEntity), 'findOne');
      findCover
        .mockResolvedValueOnce(file)
        .mockResolvedValueOnce({ ...file, status: FileStatus.PENDING })
        .mockResolvedValueOnce({
          ...file,
          purpose: CatalogImagePurpose.PACKAGE_COVER,
        });
      const purpose = CatalogImagePurpose.SERVICE_COVER;

      await expect(
        service.lockReadyCatalogCover(manager, fileId, purpose),
      ).resolves.toBeUndefined();
      expect(findCover).toHaveBeenLastCalledWith({
        where: { id: fileId },
        lock: { mode: 'pessimistic_write' },
      });
      await expect(
        service.lockReadyCatalogCover(manager, fileId, purpose),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.lockReadyCatalogCover(manager, fileId, purpose),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('includes a link in the admin view only after the file is READY', async () => {
      const viewUrl = 'https://example.invalid/signed-download';
      signDelivery.mockResolvedValue(viewUrl);
      findFile.mockResolvedValueOnce({ ...file, status: FileStatus.PENDING });

      const pending = await service.getAdminFileView(fileId, actor);
      expect(pending.status).toBe(FileStatus.PENDING);
      expect(pending).not.toHaveProperty('viewUrl');
      expect(signDelivery).not.toHaveBeenCalled();

      const ready = await service.getAdminFileView(fileId, actor);
      expect(ready).toEqual({ ...pending, status: FileStatus.READY, viewUrl });
      expect(signDelivery).toHaveBeenCalledExactlyOnceWith(file.storageKey);
    });

    it('refuses to sign when the file is pending, the purpose mismatches, or MFA is unverified', async () => {
      findFile.mockResolvedValueOnce({ ...file, status: FileStatus.PENDING });
      await expect(
        service.getCatalogImageAccess(
          fileId,
          CatalogImagePurpose.SERVICE_COVER,
          actor,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.getCatalogImageAccess(
          fileId,
          CatalogImagePurpose.PACKAGE_COVER,
          actor,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.getCatalogImageAccess(
          fileId,
          CatalogImagePurpose.SERVICE_COVER,
          { ...actor, mfaVerified: false },
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(signDelivery).not.toHaveBeenCalled();
    });

    it('does not disclose the signed link if the file is deleted during the provider lookup', async () => {
      findFile
        .mockResolvedValueOnce(file)
        .mockResolvedValueOnce({ ...file, status: FileStatus.DELETED });
      signDelivery.mockResolvedValue(
        'https://api.cloudinary.com/v1_1/test/asset/download',
      );

      await expect(
        service.getCatalogImageAccess(
          fileId,
          CatalogImagePurpose.SERVICE_COVER,
          actor,
        ),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('rejects logical deletion of a referenced image while holding the file lock', async () => {
      transactionManager.query.mockImplementation(async () => {
        expect(findLockedFile).toHaveBeenCalledExactlyOnceWith({
          where: { id: fileId },
          lock: { mode: 'pessimistic_write' },
        });
        return [{ referenced: true }];
      });

      await expect(
        service.deleteCatalogImage(fileId, 'Test reason', actor),
      ).rejects.toMatchObject({
        status: 409,
      });
      expect(getScope).toHaveBeenCalledExactlyOnceWith(
        1,
        PermissionRegistry.FILES_DELETE.code,
      );
      expect(transaction).toHaveBeenCalledExactlyOnceWith(
        'READ COMMITTED',
        expect.any(Function),
      );
      expect(transactionManager.query).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/FROM "services"[\s\S]*FROM "packages"/),
        [fileId],
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('logically deletes an unreferenced image and leaves the existing tombstone on repeat', async () => {
      transactionManager.query.mockResolvedValue([{ referenced: false }]);
      findLockedFile.mockResolvedValueOnce(file).mockResolvedValueOnce({
        ...file,
        status: FileStatus.DELETED,
        deletedAt: new Date('2026-01-02T00:00:00Z'),
      });

      await service.deleteCatalogImage(fileId, 'Test reason', actor);
      await service.deleteCatalogImage(fileId, 'Test reason', actor);

      expect(update).toHaveBeenCalledExactlyOnceWith(fileId, {
        status: FileStatus.DELETED,
        deletedAt: expect.any(Date),
      });
      expect(transactionManager.query).toHaveBeenCalledOnce();
    });
  });
});
