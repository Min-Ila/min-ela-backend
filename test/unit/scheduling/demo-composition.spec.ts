import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../project/src/config/swagger.config.js';
import { createContractApp } from '../../support/admin-contract-app.js';

afterAll(() => vi.unstubAllEnvs());

it('mounts CUS-023 in the actual Nest composition with the customer permission, and rejects anonymous requests', async () => {
  vi.stubEnv('DEMO_CUSTOMER_FLOW', 'true');
  const app = await createContractApp();
  try {
    const document = createApiDocument(app);
    const operation = document.paths['/v1/availability/windows']?.get;
    expect(operation).toMatchObject({
      'x-permission': 'availability.windows.read ALL',
      'x-authentication-intent': 'customer-protected',
      security: [{ bearer: [] }],
    });
    expect(operation?.parameters).toHaveLength(4);
    await app.init();
    await request(app.getHttpServer())
      .get(
        '/v1/availability/windows?serviceId=1&areaId=1&date=2026-12-10&phase=moving',
      )
      .expect(401);
  } finally {
    await app.close();
  }
});
