import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../project/src/config/swagger.config.js';
import { AssessmentsModule } from '../../../project/src/assessments/assessments.module.js';
import { createContractApp } from '../../support/admin-contract-app.js';

afterAll(() => vi.unstubAllEnvs());

it('does not register controllers or Orders dependencies when disabled', () => {
  expect(AssessmentsModule.forDemo(false)).toEqual({
    module: AssessmentsModule,
  });
});

it('mounts the protected CUS-024 and its versioned DTO when enabled', async () => {
  vi.stubEnv('DEMO_CUSTOMER_FLOW', 'true');
  const app = await createContractApp();
  try {
    const doc = createApiDocument(app);
    expect(
      doc.paths['/v1/orders/{orderId}/assessment-request']?.post,
    ).toMatchObject({
      'x-permission': 'assessments.request OWN',
      'x-authentication-intent': 'customer-protected',
      security: [{ bearer: [] }],
      responses: { '200': expect.any(Object) },
    });
    expect(doc.components?.schemas?.AssessmentRequestDto).toMatchObject({
      required: ['expectedVersion'],
      properties: { preferredWindow: expect.any(Object) },
    });
    await app.init();
    await request(app.getHttpServer())
      .post(
        '/v1/orders/00000000-0000-4000-8000-000000000001/assessment-request',
      )
      .send({ expectedVersion: 5 })
      .expect(401);
  } finally {
    await app.close();
  }
});
