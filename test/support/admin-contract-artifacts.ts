import type { OpenAPIObject } from '@nestjs/swagger';
import { createHash } from 'node:crypto';

type Entry = [string, string, { operationId?: string; [key: string]: unknown }];
export function contractOperations(document: OpenAPIObject): Entry[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([method]) =>
        [
          'get',
          'post',
          'put',
          'patch',
          'delete',
          'head',
          'options',
          'trace',
        ].includes(method),
      )
      .map(([method, operation]) => [method, path, operation] as Entry),
  );
}

export function operationKey(method: string, path: string) {
  return `${method.toUpperCase()} ${path}`;
}

export function contractFieldNames(document: OpenAPIObject, message: unknown) {
  const content = (
    message as { content?: Record<string, { schema?: unknown }> } | undefined
  )?.content;
  const schema =
    content?.['application/json']?.schema ??
    content?.['multipart/form-data']?.schema;
  function fields(input: unknown): string[] | undefined {
    if (!input || typeof input !== 'object') return;
    const definition = input as {
      $ref?: string;
      properties?: object;
      oneOf?: unknown[];
      anyOf?: unknown[];
      allOf?: unknown[];
    };
    if (definition.$ref)
      return fields(
        document.components?.schemas?.[definition.$ref.split('/').at(-1)!],
      );
    const variants = definition.oneOf ?? definition.anyOf ?? definition.allOf;
    if (variants)
      return [
        ...new Set(variants.flatMap((item) => fields(item) ?? [])),
      ].sort();
    if (definition.properties) return Object.keys(definition.properties).sort();
  }
  return fields(schema);
}

export function unresolvedReferences(document: OpenAPIObject) {
  const failures: string[] = [];
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if ('$ref' in value && typeof value.$ref === 'string') {
      const reference = value.$ref;
      const resolved =
        reference.startsWith('#/') &&
        reference
          .slice(2)
          .split('/')
          .reduce<unknown>(
            (current, key) =>
              current && typeof current === 'object'
                ? (current as Record<string, unknown>)[
                    key.replaceAll('~1', '/').replaceAll('~0', '~')
                  ]
                : undefined,
            document,
          );
      if (!resolved) failures.push(reference);
    }
    Object.values(value).forEach(walk);
  };
  walk(document);
  return [...new Set(failures)];
}

// Hash JSON with sorted object keys so formatting and key ordering do not affect comparisons.
function canonicalJson(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) =>
      left.localeCompare(right, 'en'),
    );
    return (
      '{' +
      entries
        .map(([key, entry]) => JSON.stringify(key) + ':' + canonicalJson(entry))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value) ?? 'null';
}

function canonicalDigest(value: unknown) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function contractVerificationInventory(
  target: OpenAPIObject,
  controlled: OpenAPIObject,
  current: OpenAPIObject,
  collection: Collection,
) {
  const runtime = new Map(
    contractOperations(controlled).map(([method, path, operation]) => [
      operationKey(method, path),
      operation,
    ]),
  );
  const defaultMount = new Set(
    contractOperations(current).map(([method, path]) =>
      operationKey(method, path),
    ),
  );
  const requests = new Map<string, string[]>();
  for (const { item } of collection.item) {
    for (const { name, request } of item) {
      const key = postmanKey(request);
      const matching = requests.get(key) ?? [];
      matching.push(name);
      requests.set(key, matching);
    }
  }

  const summary = (document: OpenAPIObject) => {
    const operations = contractOperations(document);
    return {
      paths: Object.keys(document.paths).length,
      operations: operations.length,
      schemas: Object.keys(document.components?.schemas ?? {}).length,
      adminOperations: operations.filter(([, path]) =>
        path.startsWith('/v1/admin/'),
      ).length,
      uniqueOperationIds: new Set(
        operations.map(([, , operation]) => operation.operationId),
      ).size,
      unresolvedReferences: unresolvedReferences(document),
    };
  };
  const inventory = contractOperations(target)
    .sort(
      ([leftMethod, leftPath], [rightMethod, rightPath]) =>
        leftPath.localeCompare(rightPath, 'en') ||
        leftMethod.localeCompare(rightMethod, 'en'),
    )
    .map(([method, path, operation]) => {
      const key = operationKey(method, path);
      const actual = runtime.get(key)!;
      const targetResponses = operation.responses as Record<string, unknown>;
      const controlledResponses = actual.responses as Record<string, unknown>;
      return {
        method: method.toUpperCase(),
        path,
        operationId: operation.operationId,
        mountedByDefault: defaultMount.has(key),
        permission: operation['x-permission'] ?? actual['x-permission'] ?? null,
        role: operation['x-role'] ?? null,
        authenticationIntent: operation['x-authentication-intent'] ?? null,
        security: operation.security ?? target.security ?? [],
        releaseGate: operation['x-release-gate'] ?? null,
        releaseOpenByDefault: operation['x-release-open'] ?? null,
        releaseOpenInControlled: actual['x-release-open'] ?? null,
        requestFields: contractFieldNames(target, operation.requestBody) ?? [],
        successResponseFields: Object.fromEntries(
          Object.entries(targetResponses)
            .filter(([code]) => /^[23]\d{2}$/.test(code))
            .map(([code, response]) => [
              code,
              contractFieldNames(target, response) ?? [],
            ]),
        ),
        targetStatusCodes: Object.keys(targetResponses).sort(),
        controlledOnlyStatusCodes: Object.keys(controlledResponses)
          .filter((code) => !(code in targetResponses))
          .sort(),
        targetOnlyStatusCodes: Object.keys(targetResponses)
          .filter((code) => !(code in controlledResponses))
          .sort(),
        targetOperationSha256: canonicalDigest(operation),
        postmanRequests: requests.get(key) ?? [],
      };
    });

  return {
    formatVersion: 1,
    target: {
      file: 'openapi.target.json',
      ...summary(target),
      componentsSha256: canonicalDigest(target.components),
    },
    controlled: { file: 'openapi.controlled.json', ...summary(controlled) },
    current: { file: 'openapi.current.json', ...summary(current) },
    postman: {
      file: 'postman_collection.json',
      requests: [...requests.values()].flat().length,
    },
    comparison: {
      basis:
        'Repository target compared with generated controlled and default Nest OpenAPI and repository Postman.',
      distributedHandoffCompared: false,
      digest:
        'SHA-256 of UTF-8 JSON with object keys recursively sorted by English collation. Array order is preserved.',
      scope:
        'Route keys, operation IDs, grants, authentication requirements, release gates, success codes and top-level request and success response fields. Status differences are listed separately. The component and operation digests fingerprint the full target declarations for comparisons.',
    },
    endpoints: inventory,
  };
}

interface PostmanRequest {
  method: string;
  url: string;
  auth?: { type: string };
  header?: { key: string; value: string; disabled?: boolean }[];
  body?: object;
  description?: string;
}
interface Item {
  name: string;
  request: PostmanRequest;
  response?: unknown[];
}
interface Collection {
  info: { name: string; description: string; schema: string };
  auth: unknown;
  variable: { key: string; value: string }[];
  item: { name: string; item: Item[]; auth?: unknown }[];
}

const alias: Record<string, string> = {
  addressId: 'id',
  governorateId: 'id',
  deliveryZoneId: 'id',
};

export function postmanKey(request: PostmanRequest) {
  return operationKey(
    request.method,
    request.url
      .replace(/^\{\{(?:baseUrl|staffBaseUrl)\}\}/, '')
      .split('?')[0]
      .replace(
        /\{\{(\w+)\}\}/g,
        (_, value: string) => `{${alias[value] ?? value}}`,
      ),
  );
}

const bodies: Record<string, string> = {
  staffLogin: '{}',
  confirmTotpEnrollment:
    '{"challengeId":"{{challengeId}}","code":"{{totpCode}}"}',
  verifyStaffTotp: '{"challengeId":"{{challengeId}}","code":"{{totpCode}}"}',
  acceptStaffInvitation: '{"token":"{{invitationToken}}"}',
  staffEmailProof: '{"action":"SEND"}',
  verifyStaffPhoneOtp: '{"code":"{{staffProofCode}}"}',
  activateStaff: '{"firstName":"{{firstName}}","lastName":"{{lastName}}"}',
  issueStaffInvitation:
    '{"email":"{{staffEmail}}","phone":"{{staffPhone}}","role":"ADMIN"}',
  changeStaffRole: '{"role":"OPERATIONS","reason":"OPERATIONS"}',
  assignStaffWarehouse:
    '{"warehouseId":"{{warehouseId}}","reason":"OPERATIONS"}',
  suspendCustomer: '{"reason":"POLICY","acknowledgeNoReactivation":true}',
  searchCustomerContact:
    '{"kind":"EMAIL","value":"{{customerEmail}}","purpose":"CUSTOMER_SUPPORT"}',
  revealCustomerContact: '{"purpose":"CUSTOMER_SUPPORT"}',
  readCustomerAddresses: '{"purpose":"CUSTOMER_SUPPORT"}',
  readAuditDetails: '{"purpose":"AUDIT_REVIEW"}',
  renameDeliveryZone: '{"name":"{{zoneName}}"}',
  createWarehouse:
    '{"code":"{{warehouseCode}}","name":"{{warehouseName}}","addressLine":"{{warehouseAddress}}","areaId":"{{areaId}}"}',
  editWarehouse: '{"name":"{{warehouseName}}"}',
  setWarehouseEligibility:
    '{"isStaffAssignmentEligible":true,"reason":"OPERATIONS"}',
};

function folder(path: string) {
  if (path.startsWith('/v1/staff-auth')) return 'Staff Auth and Sessions';
  if (path.startsWith('/v1/staff-onboarding')) return 'Staff Onboarding';
  if (path.startsWith('/v1/admin/staff')) return 'Admin Staff and Invitations';
  if (path.startsWith('/v1/admin/customers')) return 'Admin Customers';
  if (path.startsWith('/v1/admin/audit-events')) return 'Admin Audit';
  if (path.startsWith('/v1/admin/warehouses')) return 'Admin Warehouses';
  if (/^\/v1\/admin\/(roles|permissions)/.test(path)) return 'Admin RBAC';
  return 'Admin Geography';
}
export function buildPostman(
  document: OpenAPIObject,
  original: Collection,
  target: boolean,
) {
  const collection = structuredClone(original);
  const operations = contractOperations(document);
  const remaining = new Map(
    operations.map((entry) => [operationKey(entry[0], entry[1]), entry]),
  );
  const all = new Map(remaining);
  const staffVariables = new Set([
    'staffBaseUrl',
    'staffOrigin',
    'staffCsrfToken',
    'idempotencyKey',
  ]);
  const update = (item: Item, [method, path, operation]: Entry) => {
    const staff = /^\/v1\/(admin|staff-auth|staff-onboarding)(\/|$)/.test(path);
    if (!staff) return;
    item.request.auth = { type: 'noauth' };
    item.request.header ??= [];
    item.request.header = item.request.header.filter(
      ({ key }) =>
        !['authorization', 'origin', 'x-csrf-token'].includes(
          key.toLowerCase(),
        ),
    );
    const unsafe = !['get', 'head', 'options'].includes(method);
    if (unsafe) {
      item.request.header.push(
        { key: 'Origin', value: '{{staffOrigin}}' },
        { key: 'X-CSRF-Token', value: '{{staffCsrfToken}}' },
      );
    }
    const releaseGate = operation['x-release-gate'];
    const pricing = releaseGate === 'pricing-approval';
    if (target || pricing)
      item.request.url = item.request.url.replace(
        '{{baseUrl}}',
        '{{staffBaseUrl}}',
      );
    item.request.description = `${operation.operationId} (${typeof releaseGate === 'string' ? releaseGate : 'R0'}). Staff cookie jar only. See FRONTEND_INTEGRATION.md.`;
    if (pricing) item.request.description += ' Production admission is closed.';
    for (const match of item.request.url.matchAll(/\{\{(\w+)\}\}/g))
      staffVariables.add(match[1]);
    if (item.response) {
      item.response = item.response.map((response) =>
        typeof response === 'object' && response
          ? { ...response, originalRequest: item.request }
          : response,
      );
    }
  };
  for (const group of collection.item) {
    if (group.name.startsWith('Admin')) delete group.auth;
    group.item = group.item.filter((item) => {
      const key = postmanKey(item.request);
      const entry = all.get(key);
      if (!entry) return false;
      update(item, entry);
      remaining.delete(key);
      return true;
    });
  }
  for (const entry of remaining.values()) {
    const [method, path, operation] = entry;
    const id = operation.operationId!;
    const details = operation.parameters as
      { name: string; in: string; required?: boolean }[] | undefined;
    let url = '{{baseUrl}}' + path.replace(/\{([^}]+)\}/g, '{{$1}}');
    if (id === 'staffCallback')
      url += '?state={{staffState}}&code={{authorizationCode}}';
    const request: PostmanRequest = {
      method: method.toUpperCase(),
      url,
      header: [],
    };
    if (
      details?.some(
        ({ name, in: location }) =>
          location === 'header' && name === 'Idempotency-Key',
      )
    )
      request.header!.push({
        key: 'Idempotency-Key',
        value: '{{idempotencyKey}}',
      });
    if (operation.requestBody) {
      const raw = bodies[id] ?? '{"reason":"POLICY"}';
      request.header!.push({ key: 'Content-Type', value: 'application/json' });
      request.body = {
        mode: 'raw',
        raw,
        options: { raw: { language: 'json' } },
      };
      for (const match of raw.matchAll(/\{\{(\w+)\}\}/g))
        staffVariables.add(match[1]);
    }
    const item: Item = { name: id, request };
    update(item, entry);
    const label = folder(path);
    const existing = collection.item.find(({ name }) => name === label);
    if (existing) existing.item.push(item);
    else collection.item.push({ name: label, item: [item] });
  }
  collection.info.name = `Min-Ila Batch 03 ${target ? 'target' : 'current mount'}`;
  collection.info.description =
    'Use a private environment and separate Customer bearer and Staff cookie sessions. Pricing production admission is closed.';
  collection.variable = collection.variable.filter(
    ({ key }) => key !== 'staffAccessToken',
  );
  for (const key of staffVariables)
    if (!collection.variable.some((entry) => entry.key === key))
      collection.variable.push({ key, value: '' });
  collection.variable.find(({ key }) => key === 'baseUrl')!.value =
    'http://localhost:3000';
  collection.variable.find(({ key }) => key === 'staffBaseUrl')!.value =
    'https://staff.example.test';
  collection.variable.find(({ key }) => key === 'staffOrigin')!.value =
    'https://staff.example.test';
  return collection;
}
