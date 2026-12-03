import { HttpStatus, NotFoundException } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { PackagesService } from '../packages.service.js';
import { ServicesService } from '../services.service.js';
import { PublicCatalogController } from './public-catalog.controller.js';

const publicService = { id: 8, slug: 'full-moving' };
const services = {
  listActiveServices: vi.fn().mockResolvedValue([publicService]),
  getActiveServiceDetail: vi
    .fn()
    .mockResolvedValue({ ...publicService, supportedComponents: [] }),
};
const packages = {
  listActivePackages: vi.fn().mockResolvedValue([]),
  getActivePackageDetail: vi.fn().mockResolvedValue({ id: 1, serviceId: 8 }),
};
let app: NestExpressApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [PublicCatalogController],
    providers: [
      httpTestConfig,
      { provide: ServicesService, useValue: services },
      { provide: PackagesService, useValue: packages },
    ],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
});

afterAll(async () => app?.close());

it('serves all four versioned public routes and registers them in Swagger', async () => {
  const server = request(app.getHttpServer());
  await server.get('/v1/services').expect(HttpStatus.OK, [publicService]);
  await server
    .get('/v1/services/8')
    .expect(HttpStatus.OK, { ...publicService, supportedComponents: [] });
  await server.get('/v1/services/8/packages').expect(HttpStatus.OK, []);
  await server
    .get('/v1/packages/1')
    .expect(HttpStatus.OK, { id: 1, serviceId: 8 });
  expect(services.listActiveServices).toHaveBeenCalledExactlyOnceWith();
  expect(services.getActiveServiceDetail).toHaveBeenCalledExactlyOnceWith(8);
  expect(packages.listActivePackages).toHaveBeenCalledExactlyOnceWith(8);
  expect(packages.getActivePackageDetail).toHaveBeenCalledExactlyOnceWith(1);

  const { paths } = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().build(),
  );
  expect(Object.keys(paths)).toEqual(
    expect.arrayContaining([
      '/v1/services',
      '/v1/services/{serviceId}',
      '/v1/services/{serviceId}/packages',
      '/v1/packages/{packageId}',
    ]),
  );
});

it('rejects invalid IDs before delegation and preserves the unavailable-resource status', async () => {
  const server = request(app.getHttpServer());
  packages.getActivePackageDetail.mockClear();
  await server.get('/v1/packages/2147483648').expect(HttpStatus.BAD_REQUEST);
  await server.get('/v1/services/0/packages').expect(HttpStatus.BAD_REQUEST);
  expect(packages.getActivePackageDetail).not.toHaveBeenCalled();

  packages.getActivePackageDetail.mockRejectedValueOnce(
    new NotFoundException('Package not found'),
  );
  await server.get('/v1/packages/1').expect(HttpStatus.NOT_FOUND);
});
