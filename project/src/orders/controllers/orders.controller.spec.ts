import 'reflect-metadata';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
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

import { JwtAuthGuard } from '../../auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type { JwtVerificationService } from '../../auth/jwt-verification.service.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { configureApp } from '../../config/configure-app.js';
import { ConfigService } from '@nestjs/config';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrdersService } from '../services/orders.service.js';
import { OrdersController } from './orders.controller.js';

// Keep the real JwtAuthGuard and CurrentIdentity. Isolate only the external
// JWT verifier and the business service; no Auth0 network or database access.
vi.mock('../../auth/jwt-verification.service.js', () => ({
  JwtVerificationService: class JwtVerificationService {},
}));

const ORDER = '00000000-0000-4000-8000-000000000002';
const NEW = '00000000-0000-4000-8000-000000000003';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};
const summary = {
  id: ORDER,
  orderNumber: 'ORD-000007',
  serviceId: 3,
  packageId: null,
  status: OrderStatus.DRAFT,
  version: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const noStorage = {
  requested: false,
  storageStartDate: null,
  storageEndDate: null,
  storageDays: null,
};
const requirements = {
  missingFields: ['packageId'],
  issues: [],
  validation: {
    localChecksPassed: false,
    blockingSections: ['SERVICE'],
    issues: [
      {
        code: 'REQUIRED_FIELD',
        field: 'packageId',
        message: 'Choose a package.',
        severity: 'BLOCKING',
        category: 'INPUT',
        section: 'SERVICE',
      },
    ],
    pendingChecks: [
      'CATALOG_RECHECK',
      'GEOGRAPHY_COVERAGE',
      'OPERATIONAL_AVAILABILITY',
      'WORKFLOW_PREREQUISITES',
    ],
  },
};
const service = {
  createDraft: vi.fn(),
  listOrders: vi.fn(),
  getOrderDetails: vi.fn(),
  getOrderTimeline: vi.fn(),
  updateDraft: vi.fn(),
  deleteDraft: vi.fn(),
  restartDraft: vi.fn(),
};
const verifyAccessToken = vi.fn();
const testConfig: Record<string, unknown> = {
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: [],
  CORS_ALLOW_CREDENTIALS: false,
  TRUSTED_PROXY_ADDRESSES: [],
  HTTP_BODY_LIMIT_BYTES: 1024 * 1024,
  SWAGGER_ENABLED: false,
};

describe('Orders HTTP contract (isolated controller, real application pipe/filter)', () => {
  let app: NestExpressApplication;
  let server: Parameters<typeof request>[0];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        { provide: OrdersService, useValue: service },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => testConfig[key],
            getOrThrow: (key: string) => {
              const value = testConfig[key];

              if (value === undefined || value === null) {
                throw new Error(`Missing test config: ${key}`);
              }

              return value;
            },
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useGlobalGuards(
      new JwtAuthGuard({
        verifyAccessToken,
      } as unknown as JwtVerificationService),
    );
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Parameters<typeof request>[0];
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    verifyAccessToken.mockResolvedValue(identity);
  });

  it('protects routes before invoking the service', async () => {
    const response = await request(server)
      .post('/v1/orders')
      .set('Idempotency-Key', 'draft-http-key')
      .send({ serviceId: 3 });
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      error: { code: 'ACCESS_TOKEN_REQUIRED' },
    });
    expect(service.createDraft).not.toHaveBeenCalled();
  });

  it('returns 201 with Location for creation and 200 for resuming the same draft', async () => {
    service.createDraft
      .mockResolvedValueOnce({ created: true, order: summary })
      .mockResolvedValueOnce({ created: false, order: summary });
    const first = await request(server)
      .post('/v1/orders')
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .set('x-request-id', 'untrusted-client-correlation')
      .send({ serviceId: 3 });
    expect(first.status).toBe(201);
    expect(first.headers['x-request-id']).not.toBe(
      'untrusted-client-correlation',
    );
    expect(first.headers.location).toBe(`/v1/orders/${ORDER}`);
    expect(first.body).toEqual({ created: true, order: summary });
    const second = await request(server)
      .post('/v1/orders')
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .send({ serviceId: 3 });
    expect(second.status).toBe(200);
    expect(second.headers.location).toBeUndefined();
    expect(second.body).toEqual({ created: false, order: summary });
    expect(service.createDraft).toHaveBeenCalledWith(
      identity,
      {
        serviceId: 3,
      },
      first.headers['x-request-id'],
      'draft-http-key',
    );
  });

  it('rejects spoofed identity, string body IDs and invalid UUIDs before service calls', async () => {
    for (const body of [
      { serviceId: 3, customerId: NEW },
      { serviceId: '3' },
      {},
    ]) {
      const response = await request(server)
        .post('/v1/orders')
        .set('Idempotency-Key', 'draft-http-key')
        .set('Authorization', 'Bearer verified')
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
    }
    const invalid = await request(server)
      .get('/v1/orders/not-a-uuid')
      .set('Authorization', 'Bearer verified');
    expect(invalid.status).toBe(400);
    expect(service.createDraft).not.toHaveBeenCalled();
    expect(service.getOrderDetails).not.toHaveBeenCalled();
  });

  it('uses the existing list with typed filters and default pagination to find a draft', async () => {
    const page = {
      items: [summary],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    };
    service.listOrders.mockResolvedValue(page);
    const response = await request(server)
      .get('/v1/orders?serviceId=3&status=DRAFT')
      .set('Authorization', 'Bearer verified');
    expect(response.status).toBe(200);
    expect(response.body).toEqual(page);
    expect(service.listOrders).toHaveBeenCalledWith(identity, {
      serviceId: 3,
      status: 'DRAFT',
      page: 1,
      limit: 20,
    });
    expect(service.createDraft).not.toHaveBeenCalled();
  });

  it('loads both owner-scoped draft and progressed details with the existing not-found envelope', async () => {
    const details = {
      ...summary,
      customerNotes: null,
      addresses: {},
      stops: [],
      windows: {},
      contacts: {},
      boxQuantity: null,
      propertyDetails: null,
      tripCount: null,
      inspectionRequested: null,
      extraComponentCodes: [],
      temporaryStorage: noStorage,
      requirements,
    };
    const progressedDetails = {
      ...summary,
      status: OrderStatus.AWAITING_APPROVAL,
      stops: [],
      requestDetails: {
        customerNotes: null,
        boxQuantity: null,
        propertyDetails: null,
        tripCount: 1,
        inspectionRequested: false,
        extraComponentCodes: [],
        temporaryStorage: noStorage,
      },
      milestones: {
        confirmedAt: null,
        completedAt: null,
        closedAt: null,
        cancelledAt: null,
        storageCompletedAt: null,
      },
      allowedActions: [],
    };
    service.getOrderDetails
      .mockResolvedValueOnce(details)
      .mockRejectedValueOnce(
        new BusinessException('ORDER_NOT_FOUND', 'Order was not found', 404),
      )
      .mockResolvedValueOnce(progressedDetails);
    const getDetails = () =>
      request(server)
        .get(`/v1/orders/${ORDER}`)
        .set('Authorization', 'Bearer verified');
    const success = await getDetails();
    expect(success.status).toBe(200);
    expect(success.body).toEqual(details);
    expect(service.getOrderDetails).toHaveBeenCalledWith(identity, ORDER);
    const missing = await getDetails();
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: 'ORDER_NOT_FOUND' } });
    const progressed = await getDetails();
    expect(progressed.status).toBe(200);
    expect(progressed.body).toEqual(progressedDetails);
  });

  it('returns the customer timeline and preserves the not-found envelope', async () => {
    const timeline = [
      {
        eventType: 'ORDER_CREATED',
        occurredAt: summary.createdAt,
        status: OrderStatus.DRAFT,
      },
    ];
    service.getOrderTimeline
      .mockResolvedValueOnce(timeline)
      .mockRejectedValueOnce(
        new BusinessException('ORDER_NOT_FOUND', 'Order was not found', 404),
      );
    const getTimeline = () =>
      request(server)
        .get(`/v1/orders/${ORDER}/timeline`)
        .set('Authorization', 'Bearer verified');
    const success = await getTimeline();
    expect(success.status).toBe(200);
    expect(success.body).toEqual(timeline);
    expect(service.getOrderTimeline).toHaveBeenCalledWith(identity, ORDER);
    const missing = await getTimeline();
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: 'ORDER_NOT_FOUND' } });
    expect(service.getOrderDetails).not.toHaveBeenCalled();
  });

  it('protects timeline reads and validates order IDs before invoking the service', async () => {
    const unauthorized = await request(server).get(
      `/v1/orders/${ORDER}/timeline`,
    );
    expect(unauthorized.status).toBe(401);
    const invalid = await request(server)
      .get('/v1/orders/not-a-uuid/timeline')
      .set('Authorization', 'Bearer verified');
    expect(invalid.status).toBe(400);
    expect(service.getOrderTimeline).not.toHaveBeenCalled();
  });

  it('forwards partial updates and preserves the existing safe conflict envelope', async () => {
    service.updateDraft
      .mockResolvedValueOnce({
        changed: true,
        order: { ...summary, version: 2 },
        requirements,
        temporaryStorage: noStorage,
      })
      .mockRejectedValueOnce(
        new BusinessException(
          'ORDER_VERSION_CONFLICT',
          'Refresh the draft',
          409,
        ),
      )
      .mockRejectedValueOnce(
        new BusinessException(
          'DRAFT_VALIDATION_FAILED',
          'Invalid draft changes',
          422,
          [
            {
              code: 'FIELD_NOT_APPLICABLE',
              field: 'boxQuantity',
              message: 'This field is not applicable.',
            },
          ],
        ),
      );
    const patch = { expectedVersion: 1, boxQuantity: 4 };
    const success = await request(server)
      .patch(`/v1/orders/${ORDER}`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .send(patch);
    expect(success.status).toBe(200);
    expect(success.body).toEqual({
      changed: true,
      order: { ...summary, version: 2 },
      requirements,
      temporaryStorage: noStorage,
    });
    expect(service.updateDraft).toHaveBeenCalledWith(
      identity,
      ORDER,
      patch,
      success.headers['x-request-id'],
      'draft-http-key',
    );
    const conflict = await request(server)
      .patch(`/v1/orders/${ORDER}`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .send(patch);
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({
      error: {
        code: 'ORDER_VERSION_CONFLICT',
        message: 'Refresh the draft',
        details: [],
      },
    });
    expect(conflict.headers['x-request-id']).toBeTruthy();
    const invalid = await request(server)
      .patch(`/v1/orders/${ORDER}`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .send(patch);
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.details).toEqual([
      {
        code: 'FIELD_NOT_APPLICABLE',
        field: 'boxQuantity',
        message: 'This field is not applicable.',
      },
    ]);
  });

  it('requires a delete version and sends no response body on success', async () => {
    const invalid = await request(server)
      .delete(`/v1/orders/${ORDER}`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified');
    expect(invalid.status).toBe(400);
    expect(service.deleteDraft).not.toHaveBeenCalled();
    const response = await request(server)
      .delete(`/v1/orders/${ORDER}?expectedVersion=1`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified');
    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect(service.deleteDraft).toHaveBeenCalledWith(
      identity,
      ORDER,
      {
        expectedVersion: 1,
      },
      response.headers['x-request-id'],
      'draft-http-key',
    );
  });

  it('restarts using the explicit version only and returns the replacement Location', async () => {
    const replacement = { ...summary, id: NEW, orderNumber: 'ORD-000008' };
    service.restartDraft.mockResolvedValue(replacement);
    const response = await request(server)
      .post(`/v1/orders/${ORDER}/restart`)
      .set('Idempotency-Key', 'draft-http-key')
      .set('Authorization', 'Bearer verified')
      .send({ expectedVersion: 1 });
    expect(response.status).toBe(201);
    expect(response.headers.location).toBe(`/v1/orders/${NEW}`);
    expect(response.body).toEqual(replacement);
    expect(service.restartDraft).toHaveBeenCalledWith(
      identity,
      ORDER,
      {
        expectedVersion: 1,
      },
      response.headers['x-request-id'],
      'draft-http-key',
    );
  });

  it('documents customer order operations, including timeline, bearer auth and both create statuses in Swagger', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    expect(doc.paths['/v1/orders']?.post?.responses).toHaveProperty('201');
    expect(doc.paths['/v1/orders']?.post?.responses).toHaveProperty('200');
    expect(doc.paths['/v1/orders']?.post?.security).toEqual([{ bearer: [] }]);
    expect(doc.paths['/v1/orders']?.get).toBeDefined();
    expect(
      doc.paths['/v1/orders/{orderId}']?.get?.responses?.['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: {
            oneOf: [
              { $ref: '#/components/schemas/DraftDetailsResponseDto' },
              { $ref: '#/components/schemas/OrderDetailsResponseDto' },
            ],
          },
        },
      },
    });
    expect(doc.components?.schemas).toHaveProperty('OrderDetailsResponseDto');
    expect(
      doc.paths['/v1/orders/{orderId}/timeline']?.get?.responses?.['200'],
    ).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'array',
            items: { $ref: '#/components/schemas/CustomerTimelineEventDto' },
          },
        },
      },
    });
    expect(doc.paths['/v1/orders/{orderId}/timeline']?.get?.security).toEqual([
      { bearer: [] },
    ]);
    expect(doc.paths['/v1/orders/{orderId}']?.patch?.responses).toHaveProperty(
      '422',
    );
    expect(doc.paths['/v1/orders/{orderId}']?.delete?.responses).toHaveProperty(
      '204',
    );
    expect(
      doc.paths['/v1/orders/{orderId}/restart']?.post?.responses,
    ).toHaveProperty('201');
  });
});
