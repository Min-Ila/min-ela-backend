import { FileWorkflow } from './file-workflow.service.js';
import { createHash } from 'node:crypto';

import { NotFoundException } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants.js';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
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

import {
  legacyFileEvidence,
  testFilePublicationAuthority,
  trustedFileEvidence,
} from '../../../../test/support/file-evidence.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import { UsersService } from '../../../users/users.service.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileProcessing } from '../dto/file-view.dto.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileStatus } from '../enums/file-status.enum.js';
import { FileReconcileState } from '../enums/file-reconcile-state.enum.js';
import { FilesModule } from '../files.module.js';
import { CATALOG_IMAGE_SCANNER } from './catalog-image-scanner.js';
import type { CatalogImageScanner } from './catalog-image-scanner.js';
import { FILE_PUBLICATION_AUTHORITY } from './file-publication-policy.js';
import type { FilePublicationAuthority } from './file-publication-policy.js';
import { FilesService } from './files.service.js';

it('binds an unavailable scanner and omits publication authority in FilesModule', async () => {
  const providers: Array<{ provide?: symbol; useValue?: CatalogImageScanner }> =
    Reflect.getOwnMetadata(MODULE_METADATA.PROVIDERS, FilesModule);
  const binding = providers.find(
    ({ provide }) => provide === CATALOG_IMAGE_SCANNER,
  );
  expect(binding?.useValue).toBeDefined();
  await expect(binding?.useValue?.scan(Buffer.of(1))).resolves.toEqual({
    verdict: 'unavailable',
    reason: 'configuration_unavailable',
  });
  expect(
    providers.some(({ provide }) => provide === FILE_PUBLICATION_AUTHORITY),
  ).toBe(false);
});

describe('FilesService', () => {
  const uploaderId = 'c890601c-d4b7-4515-bf29-bc0a92765664';
  const findFile = vi.fn<Repository<FileEntity>['findOneBy']>();
  const findActor = vi.fn<UsersService['findById']>();
  const getScope = vi.fn<RolesService['getPermissionScope']>();
  const signDelivery = vi.fn<FilePublicationAuthority['signExactOriginal']>();
  const scan = vi.fn<CatalogImageScanner['scan']>();
  let buffer: Buffer;
  let moduleRef: TestingModule;
  let service: FilesService;

  beforeAll(async () => {
    buffer = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#366a93' },
    })
      .png()
      .toBuffer();
  });

  function createModule(
    scanner?: CatalogImageScanner,
    authority?: FilePublicationAuthority,
  ): Promise<TestingModule> {
    return Test.createTestingModule({
      providers: [
        FilesService,
        { provide: FileWorkflow, useValue: {} },
        {
          provide: getRepositoryToken(FileEntity),
          useValue: {
            findOneBy: findFile,
          },
        },
        { provide: UsersService, useValue: { findById: findActor } },
        { provide: RolesService, useValue: { getPermissionScope: getScope } },
        ...(scanner
          ? [{ provide: CATALOG_IMAGE_SCANNER, useValue: scanner }]
          : []),
        ...(authority
          ? [{ provide: FILE_PUBLICATION_AUTHORITY, useValue: authority }]
          : []),
      ],
    }).compile();
  }

  beforeEach(async () => {
    findFile.mockReset();
    findActor.mockReset();
    getScope.mockReset();
    signDelivery.mockReset();
    scan.mockReset();
    moduleRef = await createModule(
      { scan },
      {
        ...testFilePublicationAuthority,
        signExactOriginal: signDelivery,
      },
    );
    service = moduleRef.get(FilesService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  const fileId = 'ee5ec665-3595-419c-8c08-87cc6aa3ee42';
  const actor = { userId: uploaderId, mfaVerified: true };
  let file: FileEntity;

  beforeEach(() => {
    file = {
      ...trustedFileEvidence,
      id: fileId,
      storageKey: 'catalog/test',
      purpose: CatalogImagePurpose.SERVICE_COVER,
      status: FileStatus.READY,
      deletedAt: null,
      mimeType: 'image/png',
      sizeBytes: String(buffer.length),
      checksum: createHash('sha256').update(buffer).digest('hex'),
    } as FileEntity;
    findFile.mockResolvedValue(file);
    findActor.mockResolvedValue({
      id: uploaderId,
      status: UserStatus.ACTIVE,
      roleId: 1,
      role: { id: 1, code: RoleCode.ADMIN },
    } as never);
    getScope.mockResolvedValue(PermissionScope.ALL);
  });

  it('returns safe metadata and grants exact-original access with the matching purpose and admin scope', async () => {
    const viewUrl = 'https://fixture.invalid/signed-original';
    signDelivery.mockResolvedValue(viewUrl);
    const expected = {
      id: fileId,
      status: FileStatus.READY,
      mimeType: file.mimeType,
      sizeBytes: buffer.length,
      purpose: file.purpose,
    };

    await expect(service.getFileMetadata(fileId, actor)).resolves.toStrictEqual(
      {
        ...expected,
        processing: FileProcessing.REVIEW_REQUIRED,
      },
    );
    expect(signDelivery).not.toHaveBeenCalled();
    await expect(
      service.getCatalogImageAccess(
        fileId,
        CatalogImagePurpose.SERVICE_COVER,
        actor,
      ),
    ).resolves.toStrictEqual({
      ...expected,
      viewUrl,
      processing: FileProcessing.COMPLETE,
    });
    expect(getScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_READ.code,
    );
    expect(signDelivery).toHaveBeenCalledExactlyOnceWith(
      {
        storageKey: file.storageKey,
        assetId: file.providerAssetId,
        revision: file.providerRevision,
      },
      900,
    );
  });

  it('locks the exact file and rejects a legacy READY, pending or mismatched cover', async () => {
    const { manager } = new DataSource({ type: 'postgres' });
    const findCover = vi.spyOn(manager.getRepository(FileEntity), 'findOne');
    findCover
      .mockResolvedValueOnce(file)
      .mockResolvedValueOnce({ ...file, ...legacyFileEvidence })
      .mockResolvedValueOnce({ ...file, status: FileStatus.PENDING })
      .mockResolvedValueOnce({
        ...file,
        purpose: CatalogImagePurpose.PACKAGE_COVER,
      });
    const purpose = CatalogImagePurpose.SERVICE_COVER;

    await expect(
      service.lockReadyCatalogCover(manager, fileId, purpose, file),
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
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.lockReadyCatalogCover(manager, fileId, purpose),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('includes a link and COMPLETE only for a trusted READY file', async () => {
    const viewUrl = 'https://example.invalid/signed-download';
    signDelivery.mockResolvedValue(viewUrl);
    findFile.mockResolvedValueOnce({ ...file, status: FileStatus.PENDING });

    const pending = await service.getAdminFileView(fileId, actor);
    expect(pending.status).toBe(FileStatus.PENDING);
    expect(pending.processing).toBe(FileProcessing.PENDING);
    expect(pending).not.toHaveProperty('viewUrl');
    expect(signDelivery).not.toHaveBeenCalled();

    const ready = await service.getAdminFileView(fileId, actor);
    expect(ready).toEqual({
      ...pending,
      status: FileStatus.READY,
      processing: FileProcessing.COMPLETE,
      viewUrl,
    });
    expect(signDelivery).toHaveBeenCalledOnce();
  });

  it.each([
    ['legacy', {}, FileProcessing.PENDING],
    [
      'due',
      {
        reconcileState: FileReconcileState.DUE,
        reconcileAfter: new Date('2026-01-02'),
      },
      FileProcessing.RETRY_SCHEDULED,
    ],
    [
      'review',
      {
        reconcileState: FileReconcileState.REVIEW,
        reconcileOutcomeCode: 'FIXTURE_REVIEW',
      },
      FileProcessing.REVIEW_REQUIRED,
    ],
    [
      'inconsistent',
      { reconcileState: FileReconcileState.DUE },
      FileProcessing.REVIEW_REQUIRED,
    ],
  ] as const)(
    'preserves legacy READY metadata and omits URLs for %s evidence',
    async (_label, change, processing) => {
      findFile.mockResolvedValue({
        ...file,
        ...legacyFileEvidence,
        ...change,
      });
      await expect(
        service.getAdminFileView(fileId, actor),
      ).resolves.toStrictEqual({
        id: fileId,
        status: FileStatus.READY,
        mimeType: file.mimeType,
        sizeBytes: buffer.length,
        purpose: file.purpose,
        processing,
      });
      await expect(
        service.getPublishedCoverUrl(fileId, CatalogImagePurpose.SERVICE_COVER),
      ).resolves.toBeUndefined();
      expect(signDelivery).not.toHaveBeenCalled();
    },
  );

  it('withholds the URL when the signer is unavailable or evidence changes during signing', async () => {
    signDelivery.mockRejectedValueOnce(new Error('private diagnostic'));
    expect(await service.getAdminFileView(fileId, actor)).not.toHaveProperty(
      'viewUrl',
    );
    signDelivery.mockImplementationOnce(async () => {
      findFile.mockResolvedValue({
        ...file,
        providerRevision: 'changed-revision',
      });
      return 'https://fixture.invalid/stale';
    });
    expect(await service.getAdminFileView(fileId, actor)).not.toHaveProperty(
      'viewUrl',
    );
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
      service.getCatalogImageAccess(fileId, CatalogImagePurpose.SERVICE_COVER, {
        ...actor,
        mfaVerified: false,
      }),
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
});
