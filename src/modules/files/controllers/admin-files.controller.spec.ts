import 'reflect-metadata';

import { Test } from '@nestjs/testing';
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

import { Reflector, APP_GUARD } from '@nestjs/core';
import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../../auth/access-policy.js';
import type { AuthRequest } from '../../../auth/auth-request.interface.js';
import type { UserEntity } from '../../../users/user.entity.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import {
  MAX_CATALOG_IMAGE_BYTES,
  CatalogImagePurpose,
} from '../constants/catalog-image-policy.js';
import { FileStatus } from '../enums/file-status.enum.js';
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
  const revalidate = vi.fn();
  const getPermissionScope = vi.fn();
  const files = {
    uploadCatalogImage: vi.fn(),
    finalizeCatalogImage: vi.fn(),
    getStaffFileView: vi.fn(),
    deleteCatalogImage: vi.fn(),
  };
  let protectedApp: NestExpressApplication;
  let bindingApp: NestExpressApplication;

  beforeAll(async () => {
    const reflector = new Reflector();
    const protectedModule = await Test.createTestingModule({
      controllers: [AdminFilesController],
      providers: [
        httpTestConfig,
        AdminFilesGuard,
        { provide: FilesService, useValue: files },
        {
          provide: APP_GUARD,
          useValue: {
            canActivate(context: ExecutionContext) {
              const req = context.switchToHttp().getRequest<AuthRequest>();
              if (
                req.headers.cookie !== '__Host-staff_session=controller-fixture'
              )
                return true;
              const policy = reflector.get(AccessPolicy, context.getHandler());
              if (
                policy?.kind !== 'permission' ||
                policy.intent !== AuthenticationIntent.STAFF_PROTECTED
              )
                return true;
              const account = {
                id: userId,
                auth0Id: identity.auth0Id,
                roleId: 1,
                status: UserStatus.ACTIVE,
                role: { id: 1, code: RoleCode.ADMIN },
              } as UserEntity;
              req.authentication = {
                kind: 'staff-session',
                sessionId: 'controller-fixture',
                account,
              };
              req.access = {
                userId,
                auth0Id: identity.auth0Id,
                roleId: 1,
                role: RoleCode.ADMIN,
                permission: policy.code,
                scope: getPermissionScope(1, policy.code),
              };
              req.revalidateStaffWrite = revalidate;
              return true;
            },
          },
        },
      ],
    }).compile();
    protectedApp =
      protectedModule.createNestApplication<NestExpressApplication>();
    configureApp(protectedApp);
    await protectedApp.init();

    // Isolate request binding for writes that are intentionally closed in production.
    const bindingModule = await Test.createTestingModule({
      controllers: [AdminFilesController],
      providers: [httpTestConfig, { provide: FilesService, useValue: files }],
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
    files.uploadCatalogImage.mockResolvedValue({ fileId });
    files.finalizeCatalogImage.mockResolvedValue(view);
    files.getStaffFileView.mockResolvedValue(view);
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

  it('rejects anonymous, bearer and client-asserted MFA credentials', async () => {
    const server = request(protectedApp.getHttpServer());
    await server.get(`${path}/${fileId}`).expect(403);
    await server
      .get(`${path}/${fileId}`)
      .set('Authorization', 'Bearer fixture')
      .set('X-MFA-Verified', 'true')
      .expect(403);
    expect(getPermissionScope).not.toHaveBeenCalled();
  });

  it('requires an admitted Staff session and the exact ALL grant', async () => {
    const server = request(protectedApp.getHttpServer());
    const cookie = '__Host-staff_session=controller-fixture';
    getPermissionScope.mockReturnValue(PermissionScope.OWN);
    await server.get(`${path}/${fileId}`).set('Cookie', cookie).expect(403);
    expect(getPermissionScope).toHaveBeenLastCalledWith(
      1,
      PermissionRegistry.FILES_READ.code,
    );
    expect(files.getStaffFileView).not.toHaveBeenCalled();
    getPermissionScope.mockReturnValue(PermissionScope.ALL);
    await server
      .get(`${path}/${fileId}`)
      .set('Cookie', cookie)
      .expect(200, view);
    expect(files.getStaffFileView).toHaveBeenCalledExactlyOnceWith(
      fileId,
      actor,
      revalidate,
    );
    await server
      .post(`${path}/uploads`)
      .set('Authorization', 'Bearer fixture')
      .expect(403);
    await server
      .post(`${path}/${fileId}/finalize`)
      .set('Authorization', 'Bearer fixture')
      .expect(403);
    await server
      .delete(`${path}/${fileId}`)
      .set('Authorization', 'Bearer fixture')
      .expect(403);
  });

  it('accepts exactly 5 MiB, passes the request correlation, and rejects one extra byte', async () => {
    const image = Buffer.alloc(MAX_CATALOG_IMAGE_BYTES);
    await multipart(image)
      .set('Idempotency-Key', 'catalog-upload-1')
      .expect(201, { fileId });
    const [bytes, input, context, key] = files.uploadCatalogImage.mock.calls[0];
    expect(Buffer.isBuffer(bytes) && bytes.equals(image)).toBe(true);
    expect(input).toEqual({
      mimeType: 'image/png',
      sizeBytes: image.length,
      purpose,
    });
    expect(context).toMatchObject({ request: expect.any(Object) });
    expect(key).toBe('catalog-upload-1');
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
    expect(files.getStaffFileView).toHaveBeenCalledExactlyOnceWith(
      fileId,
      actor,
      undefined,
    );
    await server.post(`${path}/${fileId}/finalize`).set(auth).expect(200, view);
    expect(files.finalizeCatalogImage).toHaveBeenCalledExactlyOnceWith(
      fileId,
      expect.objectContaining({ request: expect.any(Object) }),
    );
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
      expect.objectContaining({ request: expect.any(Object) }),
    );
  });
});
