import { readFile, writeFile } from 'node:fs/promises';
import type { OpenAPIObject } from '@nestjs/swagger';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../src/config/swagger.config.js';
import { createContractApp } from '../../support/admin-contract-app.js';
import {
  contractOperations,
  operationKey,
  postmanKey,
  unresolvedReferences,
} from '../../support/admin-contract-artifacts.js';
import { buildCustomerDemoPostman } from '../../support/customer-demo-postman.js';

const root = new URL('../../../', import.meta.url);
const folder = 'docs/frontend/customer-demo/';
const json = async (name: string) =>
  JSON.parse(await readFile(new URL(name, root), 'utf8')) as unknown;

async function saved(name: string, value: unknown) {
  if (process.env.CUSTOMER_DEMO_CONTRACT_WRITE === '1') {
    await writeFile(
      new URL(folder + name, root),
      JSON.stringify(value, null, 2) + '\n',
    );
  } else {
    expect(await json(folder + name)).toEqual(value);
  }
}

function customerPath(path: string) {
  return /^\/v1\/(health|auth|me|governorates|locations|addresses|services|packages|orders|box-calculator|availability)(\/|$)/.test(
    path,
  );
}

/** Project a customer-only contract without changing the original operations. */
function customerDocument(runtime: OpenAPIObject): OpenAPIObject {
  const paths = Object.fromEntries(
    Object.entries(runtime.paths).filter(([path]) => customerPath(path)),
  );
  const schemas: NonNullable<
    NonNullable<OpenAPIObject['components']>['schemas']
  > = {};
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if ('$ref' in value && typeof value.$ref === 'string') {
      const name = value.$ref.split('/').at(-1)!;
      if (!value.$ref.startsWith('#/components/schemas/'))
        throw new Error(`Unexpected reference: ${value.$ref}`);
      if (!Object.hasOwn(schemas, name)) {
        const schema = runtime.components?.schemas?.[name];
        if (!schema) throw new Error(`Unresolved schema: ${name}`);
        schemas[name] = schema;
        visit(schema);
      }
    }
    Object.values(value).forEach(visit);
  };
  visit(paths);
  const bearer = runtime.components?.securitySchemes?.bearer;
  if (!bearer) throw new Error('Missing customer bearer authentication');
  return {
    openapi: runtime.openapi,
    info: {
      title: 'Min-Ila — Customer MVP (development)',
      version: '1.0-customer-demo',
      description:
        'Generated from the opt-in non-production Nest application. Customer routes only. Resource confirmation and execution are simulated; no actual financial settlement is recorded. This is not a production contract.',
    },
    servers: [{ url: 'http://localhost:3000' }],
    paths,
    components: { schemas, securitySchemes: { bearer } },
  };
}

afterAll(() => vi.unstubAllEnvs());

it('exports the real enabled customer routes, schemas and matching Postman examples, without changing the default contract', async () => {
  vi.stubEnv('DEMO_CUSTOMER_FLOW', 'true');
  const app = await createContractApp();
  try {
    const runtime = createApiDocument(app);
    const document = customerDocument(runtime);
    const entries = contractOperations(document);
    const keys = entries.map(([method, path]) => operationKey(method, path));
    const defaultDocument = (await json('openapi.json')) as OpenAPIObject;
    const oldKeys = contractOperations(defaultDocument)
      .filter(([, path]) => customerPath(path))
      .map(([method, path]) => operationKey(method, path));
    expect(keys.filter((key) => !oldKeys.includes(key)).sort()).toEqual([
      'GET /v1/availability/windows',
      'POST /v1/box-calculator/estimate',
      'POST /v1/orders/{orderId}/assessment-request',
      'POST /v1/orders/{orderId}/quotes/{quoteId}/accept',
    ]);
    expect(oldKeys.filter((key) => !keys.includes(key))).toEqual([]);
    expect(unresolvedReferences(document)).toEqual([]);
    expect(
      new Set(entries.map(([, , operation]) => operation.operationId)).size,
    ).toBe(entries.length);
    for (const [, path, operation] of entries) {
      expect(path).not.toMatch(
        /^\/v1\/(admin|staff-|inventory|operations|field|finance)/,
      );
      const security = operation.security as
        Record<string, unknown>[] | undefined;
      for (const requirement of security ?? [])
        expect(
          Object.keys(requirement).every((name) => name === 'bearer'),
        ).toBe(true);
    }
    expect(document.components?.schemas?.QuoteAllowedAction).toMatchObject({
      enum: ['REJECT', 'ACCEPT'],
    });
    expect(document.components?.schemas?.OrderStatus).toMatchObject({
      enum: expect.arrayContaining(['COMPLETED', 'CLOSED']),
    });
    const collection = buildCustomerDemoPostman(
      await json('postman_collection.json'),
    );
    const items = collection.item.flatMap((group) => group.item);
    expect(
      [...new Set(items.map(({ request }) => postmanKey(request)))].sort(),
    ).toEqual([...keys].sort());
    for (const { request } of items) {
      const [method, path] = postmanKey(request).split(' ');
      const operation = entries.find(
        ([m, p]) => m.toUpperCase() === method && p === path,
      )![2];
      const parameters = operation.parameters as
        { name: string; in: string; required?: boolean }[] | undefined;
      if (
        parameters?.some(
          (p) =>
            p.in === 'header' &&
            p.name.toLowerCase() === 'idempotency-key' &&
            p.required,
        )
      ) {
        expect(
          request.header?.some(
            (h) =>
              h.key.toLowerCase() === 'idempotency-key' &&
              h.value.startsWith('{{'),
          ),
        ).toBe(true);
      }
    }
    expect(
      collection.variable.find(({ key }) => key === 'accessToken')?.value,
    ).toBe('');
    expect(
      collection.variable.every(
        ({ value, key }) => key === 'baseUrl' || value === '',
      ),
    ).toBe(true);
    await saved('openapi.json', document);
    await saved('postman_collection.json', collection);
    const stats = {
      paths: Object.keys(document.paths).length,
      operations: entries.length,
      schemas: Object.keys(document.components?.schemas ?? {}).length,
      postmanRequests: items.length,
    };
    console.log('Customer contract:', stats);
  } finally {
    await app.close();
  }
}, 20000);
