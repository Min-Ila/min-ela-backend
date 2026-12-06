import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer, Reflector } from '@nestjs/core';
import {
  DocumentBuilder,
  SwaggerModule,
  type OperationObject,
  type SecurityRequirementObject,
} from '@nestjs/swagger';
import {
  ADMIN_RELEASE_POLICY,
  RequireAdminRelease,
  productionAdminRelease,
  type AdminRelease,
} from '../admin/admin-release.js';
import { AccessPolicy, AuthenticationIntent } from '../auth/access-policy.js';

const namedControllers = new Set([
  'AdminAuditController',
  'AdminCustomersController',
  'AdminInvitationsController',
  'AdminCustomerLifecycleController',
  'AdminStaffAssignmentsController',
  'AdminStaffDirectoryController',
  'AdminStaffLifecycleController',
  'AdminStaffReactivationController',
  'StaffAuthController',
  'StaffMfaController',
  'StaffOnboardingController',
  'StaffSessionController',
]);
const warehouseIds: Record<string, string> = {
  list: 'listWarehouses',
  get: 'getWarehouse',
  create: 'createWarehouse',
  edit: 'editWarehouse',
  setEligibility: 'setWarehouseEligibility',
};

function operationId(controller: string, method: string, version?: string) {
  if (namedControllers.has(controller)) return method;
  if (
    controller === 'DeliveryZonesController' &&
    (method === 'rename' || method === 'renameDeliveryZone')
  )
    return 'renameDeliveryZone';
  if (
    controller === 'AdminWarehousesController' ||
    controller === 'AdminWarehouseEligibilityController'
  )
    return warehouseIds[method];
  return `${controller}_${method}${version ? `_v${version.replace(/^v/, '')}` : ''}`;
}

const methodNames = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'trace',
]);
type Operation = OperationObject & {
  'x-release-gate'?: string;
  'x-release-open'?: boolean;
  'x-authentication-intent'?: AuthenticationIntent;
  'x-permission'?: string;
};

const staffOperationErrors = {
  400: [
    'Invalid request or credential mechanism',
    [
      'VALIDATION_ERROR',
      'BAD_REQUEST',
      'INVALID_AUTHORIZATION_HEADER',
      'INVALID_IDEMPOTENCY_KEY',
    ],
  ],
  401: [
    'Missing, expired or revoked Staff authentication',
    ['AUTH_REQUIRED', 'SESSION_EXPIRED', 'SESSION_REVOKED'],
  ],
  403: [
    'Forbidden request, release gate or missing browser protection',
    [
      'FORBIDDEN',
      'CSRF_REQUIRED',
      'STAFF_PROFILE_REQUIRED',
      'RECOVERY_REQUIRED',
    ],
  ],
  404: ['Resource unavailable in this namespace', ['RESOURCE_NOT_FOUND']],
  409: [
    'Current state conflicts with the command',
    [
      'CONFLICT',
      'IDEMPOTENCY_KEY_CONFLICT',
      'LAST_ELIGIBLE_ADMIN',
      'WAREHOUSE_INELIGIBLE',
      'WAREHOUSE_ASSIGNMENT_CONFLICT',
      'MFA_REPLAY',
    ],
  ],
} as const;

function applyStaffResponseMetadata(operation: Operation) {
  const errorSchema = { $ref: '#/components/schemas/ErrorResponseDto' };
  for (const [code, [description]] of Object.entries(staffOperationErrors)) {
    if (code === '404' || code === '409') continue;
    operation.responses[code] ??= { description };
    const response = operation.responses[code];
    if (response && !('$ref' in response))
      response.content ??= { 'application/json': { schema: errorSchema } };
  }
  for (const response of Object.values(operation.responses))
    if (response && !('$ref' in response)) {
      response.headers ??= {};
      response.headers['Cache-Control'] = {
        schema: { type: 'string', enum: ['no-store'] },
      };
    }
}

export function createApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Min-Ela API')
    .setDescription('Min-Ela Backend API Documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth('__Host-staff_session', { type: 'apiKey' }, 'staffSession')
    .addCookieAuth('__Host-staff_flow', { type: 'apiKey' }, 'staffFlow')
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
      'staffCsrf',
    )
    .addTag(
      'Admin Catalog',
      'Requires eligible Staff access, an ADMIN grant with ALL scope, and verified Admin MFA.',
    )
    .addTag(
      'Admin - Files',
      'Requires eligible Staff access, an ADMIN grant with ALL scope, and verified Admin MFA.',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: operationId,
  });
  const policy = [...app.get(ModulesContainer).values()].flatMap(
    ({ providers }) => providers.get(ADMIN_RELEASE_POLICY)?.instance ?? [],
  ) as AdminRelease[];
  const release = policy?.[0] ?? productionAdminRelease;
  const reflector = app.get(Reflector);
  const operations = new Map<
    string,
    { operation: Operation; method: string }
  >();
  for (const item of Object.values(document.paths)) {
    for (const [method, candidate] of Object.entries(item)) {
      if (!methodNames.has(method)) continue;
      const operation = candidate as Operation;
      if (operation.operationId)
        operations.set(operation.operationId, { operation, method });
    }
  }
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (!metatype) continue;
      for (const [name, descriptor] of Object.entries(
        Object.getOwnPropertyDescriptors(metatype.prototype),
      )) {
        const handler = descriptor.value as unknown;
        if (
          typeof handler !== 'function' ||
          !Reflect.hasOwnMetadata(METHOD_METADATA, handler)
        )
          continue;
        const matched = operations.get(operationId(metatype.name, name, '1'));
        if (!matched) continue;
        const { operation, method } = matched;
        const access = reflector.get(AccessPolicy, handler);
        const slice = reflector.getAllAndOverride(RequireAdminRelease, [
          handler,
          metatype,
        ]);
        if (slice) {
          operation['x-release-gate'] = slice;
          operation['x-release-open'] = release.R0 && release[slice];
        }
        if (access?.kind === 'permission')
          operation['x-permission'] =
            `${access.code} ${access.scopes.join('|')}`;
        if (!access) continue;
        operation['x-authentication-intent'] = access.intent;
        const unsafe = !['get', 'head', 'options'].includes(method);
        const session: SecurityRequirementObject = unsafe
          ? { staffSession: [], staffCsrf: [] }
          : { staffSession: [] };
        const flow: SecurityRequirementObject = unsafe
          ? { staffFlow: [], staffCsrf: [] }
          : { staffFlow: [] };
        switch (access.intent) {
          case AuthenticationIntent.STAFF_PROTECTED:
          case AuthenticationIntent.SESSION_REVOCATION_RESTRICTED:
            operation.security = [session];
            applyStaffResponseMetadata(operation);
            break;
          case AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED:
          case AuthenticationIntent.STAFF_MFA_RESTRICTED:
          case AuthenticationIntent.STAFF_RECOVERY_RESTRICTED:
            operation.security = [flow];
            applyStaffResponseMetadata(operation);
            break;
          case AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED:
            operation.security = release.R0
              ? [{ bearer: [] }, session]
              : [{ bearer: [] }];
            break;
        }
      }
    }
  }
  // The existing published default contract does not advertise a gated action.
  if (!document.paths['/v1/orders/{orderId}/quotes/{quoteId}/accept']) {
    const actions = document.components?.schemas?.QuoteAllowedAction;
    if (actions && 'enum' in actions) {
      actions.enum = actions.enum?.filter((value) => value !== 'ACCEPT');
    }
  }
  if (document.paths['/v1/box-calculator/estimate']) {
    const issue = document.paths['/v1/orders/{orderId}/quotes']?.post;
    if (issue)
      issue.description =
        'CUS-016. Requires quotes.request OWN. The server calculates the current order version. Automatic issuance supports Furniture Moving (Single Trip, or approved consultation), Box Rental, Box Rental + Moving and Full Moving packages. Optional temporary storage and service tax appear in the same quote totals and lines. Send expectedVersion only.';
    const quote = document.components?.schemas?.QuoteViewDto;
    if (quote && !('$ref' in quote)) {
      const agreement = quote.properties?.agreementSummary;
      if (agreement && !('$ref' in agreement))
        agreement.description =
          'Safe commercial agreement summary for ACCEPTED quotes; null otherwise. Raw acceptance snapshots are never returned.';
    }
    const timeline = document.paths['/v1/orders/{orderId}/timeline']?.get;
    if (timeline)
      timeline.description =
        'CUS-026. Requires orders.read OWN. Chronological creation, persisted status transitions and applicable storage completion including the enabled development simulation. No internal reasons, actors or audit data.';
  }
  if (!document.paths['/v1/box-calculator/estimate']) {
    const schemas = document.components?.schemas;
    if (schemas) {
      for (const name of [
        'UpdateDraftOrderDto',
        'DraftDetailsResponseDto',
        'OrderRequestDetailsResponseDto',
      ]) {
        const schema = schemas[name];
        if (schema && !('$ref' in schema) && schema.properties)
          delete schema.properties.boxCalculator;
      }
      for (const name of [
        'BoxCalculatorDraftInputDto',
        'BoxCalculatorSnapshotDto',
        'LegacyBoxCalculatorSnapshotDto',
        'BoxCalculatorPropertyType',
        'BoxCalculatorDensity',
        'BoxCalculatorInputDto',
        'BoxCalculatorEstimateDto',
      ]) {
        delete schemas[name];
      }
    }
  }
  return document;
}

export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup('docs', app, () => createApiDocument(app));
}
