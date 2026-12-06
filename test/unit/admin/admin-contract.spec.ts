import { readFile, writeFile } from 'node:fs/promises';
import request from 'supertest';
import { productionAdminRelease } from '../../../project/src/admin/admin-release.js';
import type { OpenAPIObject } from '@nestjs/swagger';
import { afterAll, expect, it, vi } from 'vitest';
import { createApiDocument } from '../../../project/src/config/swagger.config.js';
import {
  controlledRelease,
  createContractApp,
} from '../../support/admin-contract-app.js';
import {
  buildPostman,
  contractOperations,
  contractFieldNames,
  contractVerificationInventory,
  operationKey,
  postmanKey,
  unresolvedReferences,
} from '../../support/admin-contract-artifacts.js';
import { phase9OpenApi } from '../../support/phase9-openapi-overlay.js';

const root = new URL('../../../', import.meta.url);
const handoff = 'docs/frontend/batch-03/';
const baseline = handoff + 'baseline/';
const json = async (path: string) =>
  JSON.parse(await readFile(new URL(path, root), 'utf8'));
const saved = async (path: string, artifact: unknown) => {
  if (process.env.ADMIN_CONTRACT_WRITE === '1') {
    const previous = await json(path).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
    if (JSON.stringify(previous) === JSON.stringify(artifact)) return;
    await writeFile(
      new URL(path, root),
      JSON.stringify(artifact, null, 2) + '\n',
    );
  } else {
    expect(await json(path)).toEqual(artifact);
  }
};
const keys = (document: OpenAPIObject) =>
  contractOperations(document)
    .map(([method, path]) => operationKey(method, path))
    .sort();

afterAll(() => vi.unstubAllEnvs());

it('reconciles the Phase 9 design and both real Nest compositions offline', async () => {
  const current = await createContractApp();
  const controlled = await createContractApp(controlledRelease);
  try {
    const currentDocument = createApiDocument(current);
    const controlledDocument = createApiDocument(controlled);
    const target: OpenAPIObject = phase9OpenApi(
      await json(baseline + 'openapi.json'),
    );
    // The Phase 9 DTO register gives Staff phone send its own narrow response.
    // Its sample overlay reused the legacy Customer OTP component.
    const phoneSend = target.paths['/v1/staff-onboarding/phone/send-otp'].post!;
    target.components!.schemas!.StaffOtpSendView = {
      type: 'object',
      additionalProperties: false,
      properties: { resendAfterSeconds: { type: 'integer', minimum: 1 } },
      required: ['resendAfterSeconds'],
    };
    const phoneSendSuccess = phoneSend.responses['200'];
    if (!phoneSendSuccess || '$ref' in phoneSendSuccess)
      throw new Error('Invalid Staff OTP success schema');
    phoneSendSuccess.content!['application/json'].schema = {
      $ref: '#/components/schemas/StaffOtpSendView',
    };
    for (const [path, item] of Object.entries(controlledDocument.paths)) {
      if (/^\/v1\/(orders|admin\/(price-rates|tax-rates))(\/|$)/.test(path))
        target.paths[path] = structuredClone(item);
    }
    for (const [name, schema] of Object.entries(
      controlledDocument.components?.schemas ?? {},
    ))
      target.components!.schemas![name] ??= schema;
    const expected = keys(target);
    expect(keys(currentDocument)).toHaveLength(70);
    expect(keys(controlledDocument)).toEqual(expected);
    expect(expected).toHaveLength(107);
    expect(expected.filter((key) => key.includes(' /v1/admin/'))).toHaveLength(
      51,
    );
    const ids = contractOperations(target).map(
      ([, , { operationId }]) => operationId,
    );
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(expected.length);
    const runtime = new Map(
      contractOperations(controlledDocument).map((entry) => [
        operationKey(entry[0], entry[1]),
        entry[2],
      ]),
    );
    const discrepancies: unknown[] = [];
    for (const [method, path, op] of contractOperations(target)) {
      const actual = runtime.get(operationKey(method, path))!;
      if (
        op.operationId !== actual.operationId ||
        (op['x-permission'] && op['x-permission'] !== actual['x-permission'])
      )
        discrepancies.push({
          method,
          path,
          design: op.operationId,
          actual: actual.operationId,
          grant: [op['x-permission'], actual['x-permission']],
        });
      const expectedSuccess = Object.keys(op.responses as object).filter(
        (code) => /^[23]\d{2}$/.test(code),
      );
      const declared = Object.keys(actual.responses as object);
      if (expectedSuccess.some((status) => !declared.includes(status)))
        discrepancies.push({ method, path, expectedSuccess, declared });
      expect(
        contractFieldNames(controlledDocument, actual.requestBody),
        `${method} ${path} request fields`,
      ).toEqual(contractFieldNames(target, op.requestBody));
      for (const code of expectedSuccess) {
        expect(
          contractFieldNames(
            controlledDocument,
            (actual.responses as Record<string, unknown>)[code],
          ),
          `${method} ${path} response fields ${code}`,
        ).toEqual(
          contractFieldNames(
            target,
            (op.responses as Record<string, unknown>)[code],
          ),
        );
      }
      if (actual['x-release-gate']) {
        op['x-release-gate'] = actual['x-release-gate'];
        op['x-release-open'] = false;
        expect(actual['x-release-open']).toBe(
          actual['x-release-gate'] !== 'pricing-approval',
        );
      }
      if (actual['x-authentication-intent'])
        op['x-authentication-intent'] = actual['x-authentication-intent'];
      if (op.operationId === 'listCustomers') {
        const parameters = op.parameters as object[];
        parameters.push(
          ...['firstName', 'lastName'].map((name) => ({
            name,
            in: 'query',
            required: false,
            schema: { type: 'string', minLength: 2, maxLength: 100 },
          })),
        );
      }
      if (op.operationId === 'staffLogin')
        (op.requestBody as { required: boolean }).required = false;
      const key = operationKey(method, path);
      expect(actual.security ?? [], key + ' security').toEqual(
        op.security ?? [],
      );
      if (actual['x-release-gate'] === 'pricing-approval') {
        expect(op).toMatchObject({
          'x-role': 'ADMIN',
          'x-permission': expect.stringMatching(/^pricing\..+ ALL$/),
          'x-release-open': false,
          'x-authentication-intent': 'staff-protected',
          security: [
            method === 'get'
              ? { staffSession: [] }
              : { staffSession: [], staffCsrf: [] },
          ],
        });
      } else if (path.startsWith('/v1/admin/')) {
        expect(op).toMatchObject({
          'x-role': 'ADMIN',
          'x-permission': expect.stringMatching(/ ALL$/),
          'x-release-gate': expect.stringMatching(/^R[1-9]$/),
          'x-release-open': false,
          'x-authentication-intent': 'staff-protected',
        });
      }
    }
    expect(discrepancies).toEqual([]);
    target.info.version = '1.0-batch.03';
    currentDocument.info.description +=
      '. Mounted Administrative routes remain release-gated.';
    for (const document of [target, currentDocument, controlledDocument])
      expect(unresolvedReferences(document)).toEqual([]);
    const original = await json(baseline + 'postman_collection.json');
    const commerce = await json('test/support/commerce-postman-examples.json');
    original.item.push(...commerce.item);
    for (const variable of commerce.variable) {
      if (
        !original.variable.some(
          ({ key }: { key: string }) => key === variable.key,
        )
      )
        original.variable.push(variable);
    }
    const collection = buildPostman(target, original, true);
    const mounted = buildPostman(currentDocument, original, false);
    const requests = (value: typeof collection) =>
      value.item.flatMap(({ item }) =>
        item.map(({ request }) => postmanKey(request)),
      );
    expect(requests(collection)).toHaveLength(expected.length + 1);
    expect(requests(mounted)).toHaveLength(keys(currentDocument).length + 1);
    expect([...new Set(requests(collection))].sort()).toEqual(expected);
    expect([...new Set(requests(mounted))].sort()).toEqual(
      keys(currentDocument),
    );
    for (const { item } of collection.item) {
      for (const { request } of item) {
        const path = postmanKey(request).split(' ')[1];
        if (/^\/v1\/admin\/(price-rates|tax-rates)(\/|$)/.test(path)) {
          expect(request.description).toContain('admission is closed');
        }
        if (!/^\/v1\/(admin|staff-auth|staff-onboarding)\//.test(path))
          continue;
        expect(request.auth).toEqual({ type: 'noauth' });
        expect(request.url.startsWith('{{staffBaseUrl}}')).toBe(true);
        const headers = request.header?.map(({ key }) => key.toLowerCase());
        expect(headers).not.toContain('authorization');
        if (request.method !== 'GET') {
          expect(headers).toContain('origin');
          expect(headers).toContain('x-csrf-token');
        }
      }
    }
    const mountedDocument = createApiDocument(current);
    await saved('openapi.json', mountedDocument);
    await saved('swagger.json', mountedDocument);
    await saved(handoff + 'openapi.current.json', currentDocument);
    await saved(handoff + 'openapi.target.json', target);
    await saved(handoff + 'openapi.controlled.json', controlledDocument);
    await saved('postman_collection.json', mounted);
    await saved(handoff + 'postman_collection.json', collection);
    await saved(
      handoff + 'contract-verification.json',
      contractVerificationInventory(
        target,
        controlledDocument,
        currentDocument,
        collection,
      ),
    );
    await saved(handoff + 'postman_environment.example.json', {
      name: 'Min-Ila Batch 03 local example',
      values: collection.variable.map(({ key, value }) => ({
        key,
        value: ['baseUrl', 'staffBaseUrl', 'staffOrigin'].includes(key)
          ? value
          : '',
        enabled: true,
        type: /token|credential|code/i.test(key) ? 'secret' : 'default',
      })),
      _postman_variable_scope: 'environment',
    });
  } finally {
    await Promise.all([current.close(), controlled.close()]);
  }
}, 20_000);

it('keeps R1 directory mounted independently from R8 and fails closed at the HTTP boundary', async () => {
  const current = await createContractApp();
  const r1 = await createContractApp({
    ...productionAdminRelease,
    R0: true,
    R1: true,
  });
  try {
    const document = createApiDocument(r1);
    expect(document.paths['/v1/admin/staff'].get).toMatchObject({
      'x-release-gate': 'R1',
    });
    expect(document.paths['/v1/admin/staff/{userId}/role']).toBeUndefined();
    expect(
      document.paths['/v1/admin/staff/{userId}/warehouse'],
    ).toBeUndefined();
    await Promise.all([current.init(), r1.init()]);
    await request(current.getHttpServer()).get('/v1/admin/staff').expect(404);
    await request(current.getHttpServer())
      .get('/v1/admin/audit-events')
      .set('Authorization', 'Bearer synthetic-not-sent-to-provider')
      .set('Cookie', '__Host-staff_session=synthetic')
      .expect('Cache-Control', 'no-store')
      .expect(400);
    const denied = await request(r1.getHttpServer())
      .get('/v1/admin/staff')
      .expect('Cache-Control', 'no-store');
    // The deliberately offline application has no rate-limit store or Staff authority.
    expect([401, 403, 503]).toContain(denied.status);
  } finally {
    await Promise.all([current.close(), r1.close()]);
  }
}, 20_000);
