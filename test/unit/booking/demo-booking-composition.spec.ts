import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../project/src/config/swagger.config.js';
import { createContractApp } from '../../support/admin-contract-app.js';

afterAll(() => vi.unstubAllEnvs());

it('mounts the protected CUS-019 with the approved request body and action enum only when enabled', async () => {
  vi.stubEnv('DEMO_CUSTOMER_FLOW', 'true');
  const app = await createContractApp();
  try {
    const doc = createApiDocument(app);
    expect(
      doc.paths['/v1/orders/{orderId}/quotes/{quoteId}/accept']?.post,
    ).toMatchObject({
      'x-permission': 'quotes.accept OWN',
      'x-authentication-intent': 'customer-protected',
      security: [{ bearer: [] }],
      responses: { '200': expect.any(Object) },
    });
    expect(doc.components?.schemas?.QuoteAllowedAction).toMatchObject({
      enum: ['REJECT', 'ACCEPT'],
    });
    expect(doc.components?.schemas?.QuoteAcceptDto).toMatchObject({
      required: expect.arrayContaining([
        'consent',
        'expectedVersion',
        'requestHash',
      ]),
    });
    await app.init();
    await request(app.getHttpServer())
      .post(
        '/v1/orders/00000000-0000-4000-8000-000000000001/quotes/00000000-0000-4000-8000-000000000002/accept',
      )
      .send({ expectedVersion: 5, consent: true, requestHash: 'a'.repeat(64) })
      .expect(401);
  } finally {
    await app.close();
  }
});
