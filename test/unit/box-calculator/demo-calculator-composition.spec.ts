import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../project/src/config/swagger.config.js';
import { BoxCalculatorModule } from '../../../project/src/orders/box-calculator/box-calculator.module.js';
import { createContractApp } from '../../support/admin-contract-app.js';

afterAll(() => vi.unstubAllEnvs());

it('does not register the provisional estimator when the flag is disabled', () => {
  expect(BoxCalculatorModule.forDemo(false)).toEqual({
    module: BoxCalculatorModule,
  });
});

it('mounts CUS-022 with the correct permissions, DTO and optional draft fields', async () => {
  vi.stubEnv('DEMO_CUSTOMER_FLOW', 'true');
  const app = await createContractApp();
  try {
    const doc = createApiDocument(app);
    expect(doc.paths['/v1/box-calculator/estimate']?.post).toMatchObject({
      'x-permission': 'calculator.estimate ALL',
      'x-authentication-intent': 'customer-protected',
      security: [{ bearer: [] }],
      responses: { '200': expect.any(Object) },
    });
    expect(doc.components?.schemas?.BoxCalculatorInputDto).toMatchObject({
      required: expect.arrayContaining([
        'serviceId',
        'propertyType',
        'roomsCount',
        'density',
      ]),
      properties: {
        propertyType: expect.any(Object),
        roomsCount: expect.any(Object),
      },
    });
    expect(doc.components?.schemas?.BoxCalculatorInputDto).not.toHaveProperty(
      'properties.areaM2',
    );
    expect(
      doc.components?.schemas?.BoxCalculatorDraftInputDto,
    ).not.toHaveProperty('properties.areaM2');
    expect(doc.components?.schemas?.BoxCalculatorPropertyType).toMatchObject({
      enum: ['HOME', 'OFFICE'],
    });
    expect(doc.components?.schemas?.UpdateDraftOrderDto).toMatchObject({
      properties: { boxCalculator: expect.any(Object) },
    });
    await app.init();
    await request(app.getHttpServer())
      .post('/v1/box-calculator/estimate')
      .send({
        serviceId: 1,
        propertyType: 'HOME',
        roomsCount: 3,
        density: 'medium',
      })
      .expect(401);
  } finally {
    await app.close();
  }
});
