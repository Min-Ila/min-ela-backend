import 'reflect-metadata';

import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { JwtVerificationService } from '../../../auth/jwt-verification.service.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import { UsersService } from '../../../users/users.service.js';
import {
  MAX_CATALOG_IMAGE_BYTES,
  CatalogImagePurpose,
} from '../constants/catalog-image-policy.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileStatus } from '../enums/file-status.enum.js';
import { CloudinaryStorageService } from '../services/cloudinary-storage.service.js';
import { FilesService } from '../services/files.service.js';
import { AdminFilesController } from './admin-files.controller.js';
import {
  AdminFilesGuard,
  type AdminFilesRequest,
} from './admin-files.guard.js';
import type { ExecutionContext } from '@nestjs/common';

describe('AdminFilesController', () => {
  const path = '/v1/admin/files';
  const fileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
  const userId = '18d03892-5c66-4a80-acdc-ba5b45f780ee';
  const identity = {
    auth0Id: 'auth0|fixture',
    clientId: 'test',
    issuedAt: 1,
    expiresAt: 2,
  };
  const actor = { userId, mfaVerified: true };
  const purpose = CatalogImagePurpose.SERVICE_COVER;
  const view = {
    id: fileId,
    status: FileStatus.PENDING,
    purpose,
    mimeType: 'image/png',
    sizeBytes: 3,
  };
  const verifyAccessToken = vi.fn();
  const findByAuth0Id = vi.fn();
  const getPermissionScope = vi.fn();
  const files = {
    uploadCatalogImage: vi.fn(),
    finalizeCatalogImage: vi.fn(),
    getAdminFileView: vi.fn(),
    deleteCatalogImage: vi.fn(),
  };
  let protectedApp: NestExpressApplication;
  let bindingApp: NestExpressApplication;

  beforeAll(async () => {
    const verifier = {
      provide: JwtVerificationService,
      useValue: { verifyAccessToken },
    };
    const protectedModule = await Test.createTestingModule({
      controllers: [AdminFilesController],
      providers: [
        httpTestConfig,
        verifier,
        AdminFilesGuard,
        FilesService,
        { provide: getRepositoryToken(FileEntity), useValue: {} },
        { provide: CloudinaryStorageService, useValue: {} },
        { provide: UsersService, useValue: { findByAuth0Id } },
        { provide: RolesService, useValue: { getPermissionScope } },
      ],
    }).compile();
    protectedApp =
      protectedModule.createNestApplication<NestExpressApplication>();
    configureApp(protectedApp);
    await protectedApp.init();

    // Isolate request binding for writes that are intentionally closed in production.
    const bindingModule = await Test.createTestingModule({
      controllers: [AdminFilesController],
      providers: [
        httpTestConfig,
        verifier,
        { provide: FilesService, useValue: files },
      ],
    })
      .overrideGuard(AdminFilesGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest<AdminFilesRequest>().fileActor =
            actor;
          return true;
        },
      })
      .compile();
    bindingApp = bindingModule.createNestApplication<NestExpressApplication>();
    configureApp(bindingApp);
    await bindingApp.init();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    verifyAccessToken.mockResolvedValue(identity);
    findByAuth0Id.mockResolvedValue({
      id: userId,
      roleId: 1,
      status: UserStatus.ACTIVE,
      role: { id: 1, code: RoleCode.ADMIN },
    });
    files.uploadCatalogImage.mockResolvedValue({ fileId });
    files.finalizeCatalogImage.mockResolvedValue(view);
    files.getAdminFileView.mockResolvedValue(view);
  });

  afterAll(async () => {
    await Promise.all([protectedApp?.close(), bindingApp?.close()]);
  });

  function multipart(image: Buffer) {
    return request(bindingApp.getHttpServer())
      .post(`${path}/uploads`)
      .set('Authorization', 'Bearer fixture')
      .field('mimeType', 'image/png')
      .field('sizeBytes', image.length)
      .field('purpose', purpose)
      .attach('file', image, 'cover.png');
  }

  it('requires a bearer token and rejects unverified MFA', async () => {
    const server = request(protectedApp.getHttpServer());
    await server.get(`${path}/${fileId}`).expect(401);
    await server
      .get(`${path}/${fileId}`)
      .set('Authorization', 'Bearer fixture')
      .set('X-MFA-Verified', 'true')
      .expect(403);
    expect(findByAuth0Id).not.toHaveBeenCalled();
  });

  it('enforces the local grant and closes all writes while auditing is unavailable', async () => {
    verifyAccessToken.mockResolvedValue({ ...identity, mfaVerified: true });
    const server = request(protectedApp.getHttpServer());
    await server
      .get(`${path}/${fileId}`)
      .set('Authorization', 'Bearer fixture')
      .expect(403);
    expect(getPermissionScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_READ.code,
    );
    getPermissionScope.mockResolvedValue(PermissionScope.ALL);
    await server
      .post(`${path}/uploads`)
      .set('Authorization', 'Bearer fixture')
      .expect(503);
    expect(getPermissionScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_UPLOAD.code,
    );
    await server
      .post(`${path}/${fileId}/finalize`)
      .set('Authorization', 'Bearer fixture')
      .expect(503);
    expect(getPermissionScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_FINALIZE.code,
    );
    await server
      .delete(`${path}/${fileId}`)
      .set('Authorization', 'Bearer fixture')
      .expect(503);
    expect(getPermissionScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_DELETE.code,
    );
    expect(findByAuth0Id).toHaveBeenCalledWith(identity.auth0Id);
  });

  it('accepts exactly 5 MiB, delegates with the local actor, and rejects one extra byte', async () => {
    const image = Buffer.alloc(MAX_CATALOG_IMAGE_BYTES);
    await multipart(image).expect(201, { fileId });
    const [bytes, input, uploader] = files.uploadCatalogImage.mock.calls[0];
    expect(Buffer.isBuffer(bytes) && bytes.equals(image)).toBe(true);
    expect(input).toEqual({
      mimeType: 'image/png',
      sizeBytes: image.length,
      purpose,
    });
    expect(uploader).toBe(userId);
    await multipart(Buffer.alloc(MAX_CATALOG_IMAGE_BYTES + 1)).expect(413);
    expect(files.uploadCatalogImage).toHaveBeenCalledTimes(1);
  });

  it('rejects a second part, a client-supplied uploader, and an invalid checksum', async () => {
    const image = Buffer.alloc(3);
    await multipart(image).attach('file', image, 'second.png').expect(400);
    await multipart(image).field('uploadedBy', userId).expect(400);
    await multipart(image).field('checksum', 'invalid').expect(400);
    expect(files.uploadCatalogImage).not.toHaveBeenCalled();
  });

  it('validates path and delete reason, and delegates to the existing operations', async () => {
    const server = request(bindingApp.getHttpServer());
    const auth = { Authorization: 'Bearer fixture' };
    await server.get(`${path}/invalid`).set(auth).expect(400);
    await server.get(`${path}/${fileId}`).set(auth).expect(200, view);
    expect(files.getAdminFileView).toHaveBeenCalledExactlyOnceWith(
      fileId,
      actor,
    );
    await server.post(`${path}/${fileId}/finalize`).set(auth).expect(200, view);
    expect(files.finalizeCatalogImage).toHaveBeenCalledExactlyOnceWith(fileId);
    await server
      .delete(`${path}/${fileId}`)
      .set(auth)
      .send({ reason: '  ' })
      .expect(400);
    await server
      .delete(`${path}/${fileId}`)
      .set(auth)
      .send({ reason: ' Retired cover ' })
      .expect(204);
    expect(files.deleteCatalogImage).toHaveBeenCalledExactlyOnceWith(
      fileId,
      'Retired cover',
      actor,
    );
  });
});
