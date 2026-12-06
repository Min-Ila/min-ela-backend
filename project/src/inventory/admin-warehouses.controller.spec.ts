import { randomUUID } from 'node:crypto';
import { AccessPolicy, AuthenticationIntent } from '../auth/access-policy.js';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MODULE_METADATA } from '@nestjs/common/constants.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { httpTestConfig } from '../../../test/support/http.js';
import { configureApp } from '../config/configure-app.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import {
  AdminWarehouseEligibilityController,
  AdminWarehousesController,
} from './admin-warehouses.controller.js';
import { InventoryModule } from './inventory.module.js';
import { WarehouseReferences } from './warehouse-references.service.js';

describe('prepared warehouse HTTP operations', () => {
  const id = randomUUID();
  const root = '/v1/admin/warehouses';
  const references = {
    list: vi.fn(() => ({
      items: [],
      page: 2,
      limit: 10,
      total: 0,
      totalPages: 0,
    })),
    get: vi.fn(() => ({ id })),
    create: vi.fn(() => ({ id })),
    edit: vi.fn(() => ({ id })),
    setEligibility: vi.fn(() => ({ id })),
  };
  let app: NestExpressApplication;

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({
      controllers: [
        AdminWarehousesController,
        AdminWarehouseEligibilityController,
      ],
      providers: [
        httpTestConfig,
        { provide: WarehouseReferences, useValue: references },
      ],
    }).compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => app?.close());

  it('keeps R7 and R8 outside production registration and applies exact Staff permissions', () => {
    expect(
      Reflect.getOwnMetadata(MODULE_METADATA.CONTROLLERS, InventoryModule) ??
        [],
    ).toEqual([]);
    for (const [handler, code] of [
      [
        AdminWarehousesController.prototype.list,
        PermissionRegistry.WAREHOUSES_READ.code,
      ],
      [
        AdminWarehousesController.prototype.get,
        PermissionRegistry.WAREHOUSES_READ.code,
      ],
      [
        AdminWarehousesController.prototype.create,
        PermissionRegistry.WAREHOUSES_CREATE.code,
      ],
      [
        AdminWarehousesController.prototype.edit,
        PermissionRegistry.WAREHOUSES_UPDATE.code,
      ],
      [
        AdminWarehouseEligibilityController.prototype.setEligibility,
        PermissionRegistry.WAREHOUSES_UPDATE.code,
      ],
    ] as const) {
      expect(Reflect.getMetadata(AccessPolicy.KEY, handler)).toMatchObject({
        kind: 'permission',
        intent: AuthenticationIntent.STAFF_PROTECTED,
        code,
        scopes: [PermissionScope.ALL],
      });
    }
  });

  it('binds bounded list filters and UUID detail', async () => {
    await request(app.getHttpServer())
      .get(root)
      .query({ isActive: 'false', page: '2', limit: '10' })
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(references.list).toHaveBeenCalledWith({
      isActive: false,
      page: 2,
      limit: 10,
    });
    await request(app.getHttpServer())
      .get(root + '/' + id)
      .expect(200, { id });
    await request(app.getHttpServer())
      .get(root + '/invalid')
      .expect(400);
    await request(app.getHttpServer())
      .get(root)
      .query({ cursor: 'bad' })
      .expect(400);
  });

  it('binds create, edit and the dedicated eligibility command with idempotency keys', async () => {
    const http = request(app.getHttpServer());
    await http
      .post(root)
      .set('Idempotency-Key', 'create-01')
      .send({
        code: 'WH_01',
        areaId: '1',
        name: ' Warehouse ',
        addressLine: 'Address',
        latitude: 0,
        longitude: 0,
      })
      .expect('Location', root + '/' + id)
      .expect(201);
    expect(references.create).toHaveBeenCalledWith(
      {
        code: 'WH_01',
        areaId: '1',
        name: 'Warehouse',
        addressLine: 'Address',
        latitude: 0,
        longitude: 0,
      },
      'create-01',
      undefined,
      expect.any(Object),
    );
    await http
      .patch(root + '/' + id)
      .set('Idempotency-Key', 'edit-01')
      .send({ name: 'Renamed' })
      .expect(200);
    await http
      .patch(root + '/' + id + '/assignment-eligibility')
      .set('Idempotency-Key', 'eligible-01')
      .send({ isStaffAssignmentEligible: true, reason: 'OPERATIONS' })
      .expect(200);
    expect(references.setEligibility).toHaveBeenCalledWith(
      id,
      { isStaffAssignmentEligible: true, reason: 'OPERATIONS' },
      'eligible-01',
      undefined,
      expect.any(Object),
    );
  });

  it('rejects partial coordinates, operational flags and untyped reasons', async () => {
    const http = request(app.getHttpServer());
    await http
      .post(root)
      .send({
        code: 'WH_02',
        areaId: '1',
        name: 'Warehouse',
        addressLine: 'Address',
        latitude: 33,
      })
      .expect(400);
    await http
      .patch(root + '/' + id)
      .send({ isActive: true })
      .expect(400);
    await http
      .patch(root + '/' + id + '/assignment-eligibility')
      .send({ isStaffAssignmentEligible: true, reason: 'free text' })
      .expect(400);
  });
});
