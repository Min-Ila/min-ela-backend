import { ForbiddenException } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { JwtVerificationService } from '../../../auth/jwt-verification.service.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { FilesService } from '../../files/services/files.service.js';
import {
  CATALOG_IMAGE_AUDIT,
  CatalogImagesService,
} from '../catalog-images.service.js';
import { PackagesService } from '../packages.service.js';
import { ServiceComponentsService } from '../service-components.service.js';
import { ServicesService } from '../services.service.js';
import { AdminCatalogController } from './admin-catalog.controller.js';

const actor = { userId: 'local-admin', mfaVerified: true };
const identity = { auth0Id: 'auth0|fixture', mfaVerified: true };
const verifyAccessToken = vi.fn().mockResolvedValue(identity);
const authorizeHttpFileActor = vi.fn().mockResolvedValue(actor);
const recordCatalogChange = vi.fn();
const audit = { record: vi.fn(), recordCatalogChange };
const listAdminPackages = vi.fn().mockResolvedValue([]);
const updatePackage = vi.fn().mockResolvedValue({ id: 1 });
let app: NestExpressApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [AdminCatalogController],
    providers: [
      httpTestConfig,
      CatalogImagesService,
      { provide: CATALOG_IMAGE_AUDIT, useValue: audit },
      { provide: JwtVerificationService, useValue: { verifyAccessToken } },
      { provide: FilesService, useValue: { authorizeHttpFileActor } },
      { provide: ServicesService, useValue: {} },
      { provide: ServiceComponentsService, useValue: {} },
      {
        provide: PackagesService,
        useValue: { listAdminPackages, updatePackage },
      },
    ],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
});

afterAll(async () => app?.close());

it('registers the six routes in Swagger and binds numeric and false filters', async () => {
  const { paths } = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().build(),
  );
  for (const [collection, id] of [
    ['services', 'serviceId'],
    ['service-components', 'componentId'],
    ['packages', 'packageId'],
  ]) {
    expect(paths[`/v1/admin/${collection}`]?.get).toBeDefined();
    expect(paths[`/v1/admin/${collection}/{${id}}`]?.patch).toBeDefined();
  }
  await request(app.getHttpServer())
    .get('/v1/admin/packages?serviceId=8&isActive=false')
    .set('Authorization', 'Bearer fixture')
    .expect(200, []);
  expect(listAdminPackages).toHaveBeenLastCalledWith(
    { serviceId: 8, isActive: false },
    actor,
  );
  expect(authorizeHttpFileActor).toHaveBeenLastCalledWith(
    identity.auth0Id,
    true,
    'catalog.packages.read',
  );
});

it('requires JWT, verified MFA and the route grant, and closes writes without central audit', async () => {
  const server = request(app.getHttpServer());
  await server.get('/v1/admin/services').expect(401);
  verifyAccessToken.mockResolvedValueOnce({ auth0Id: identity.auth0Id });
  authorizeHttpFileActor.mockRejectedValueOnce(
    new ForbiddenException('MFA required'),
  );
  await server
    .get('/v1/admin/services')
    .set('Authorization', 'Bearer fixture')
    .set('X-MFA-Verified', 'true')
    .expect(403);
  expect(authorizeHttpFileActor).toHaveBeenLastCalledWith(
    identity.auth0Id,
    false,
    'catalog.services.read',
  );
  authorizeHttpFileActor.mockRejectedValueOnce(
    new ForbiddenException('Permission required'),
  );
  await server
    .get('/v1/admin/service-components')
    .set('Authorization', 'Bearer fixture')
    .expect(403);
  expect(authorizeHttpFileActor).toHaveBeenLastCalledWith(
    identity.auth0Id,
    true,
    'catalog.components.read',
  );

  const requireWrite = vi.spyOn(
    app.get(CatalogImagesService),
    'requireAdminWrite',
  );
  try {
    const withoutAudit = new CatalogImagesService(app.get(FilesService));
    requireWrite.mockImplementation((currentActor, requestId) =>
      withoutAudit.requireAdminWrite(currentActor, requestId),
    );
    await server
      .patch('/v1/admin/packages/1')
      .set('Authorization', 'Bearer fixture')
      .send({ nameEn: 'Package', reason: 'Edit name' })
      .expect(503);
    expect(updatePackage).not.toHaveBeenCalled();
  } finally {
    requireWrite.mockRestore();
  }
});

it('validates the package patch and delegates a valid edit with trusted audit context', async () => {
  const server = request(app.getHttpServer());
  for (const patch of [
    { isActive: false },
    { isActive: null, reason: 'Edit' },
    { serviceId: 2, isActive: false, reason: 'Edit' },
    { reason: 'No editable fields' },
    { nameEn: 'Package', reason: 'Edit', requestId: 'client-body-value' },
  ]) {
    await server
      .patch('/v1/admin/packages/1')
      .set('Authorization', 'Bearer fixture')
      .send(patch)
      .expect(400);
  }
  const response = await server
    .patch('/v1/admin/packages/1')
    .set('Authorization', 'Bearer fixture')
    .set('X-Request-Id', 'client-header-value')
    .send({ isActive: false, reason: ' Retire ' })
    .expect(200, { id: 1 });
  expect(response.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
  expect(updatePackage).toHaveBeenCalledExactlyOnceWith(
    1,
    { isActive: false, reason: 'Retire' },
    actor,
    {
      actor,
      requestId: response.headers['x-request-id'],
      record: expect.any(Function),
    },
  );
  expect(authorizeHttpFileActor).toHaveBeenLastCalledWith(
    identity.auth0Id,
    true,
    'catalog.packages.update',
  );
});
