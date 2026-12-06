import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import {
  AuditCorrelation,
  projectAuditAttribution,
  userAuditContext,
} from '../../../project/src/audit/audit-event.js';
import {
  projectAuditEvent,
  type AuditEvent,
} from '../../../project/src/audit/audit-projections.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import {
  toAuditDetails,
  toAuditMetadata,
} from '../../../project/src/audit/audit-read-projections.js';
import type { AuditChange } from '../../../project/src/audit/dto/admin-audit.dto.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import {
  CatalogAuditAdapter,
  type CatalogAuditChange,
} from '../../../project/src/catalog/catalog-audit.adapter.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const requestId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const operationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const request = AuditCorrelation.fromResponse({ getHeader: () => requestId });
const operation = AuditCorrelation.fromOperation(operationId);
const { principal } = userAuditContext(actorId, request);

describe('Audit attribution', () => {
  it('uses the trusted local user ID and the server request ID', () => {
    expect(projectAuditAttribution({ principal, request })).toEqual({
      actorType: WorkflowActorType.USER,
      actorId,
      actorRef: null,
      requestId,
      operationId: null,
    });
  });

  it.each([
    WorkflowActorType.SYSTEM,
    WorkflowActorType.WORKER,
    WorkflowActorType.BOOTSTRAP,
  ])('attributes %s to a stable reference and operation', (type) => {
    const actorRef = 'min-ela:identity-reconciliation';
    expect(
      projectAuditAttribution({ principal: { type, actorRef }, operation }),
    ).toEqual({
      actorType: type,
      actorId: null,
      actorRef,
      requestId: null,
      operationId,
    });
  });

  it.each([
    [
      'unknown actor kind',
      {
        principal: { type: 'RECOVERY_APPROVER', actorRef: 'ops:person' },
        operation,
      },
    ],
    ['USER without local ID', { principal: { type: 'USER' }, request }],
    [
      'USER with a ref',
      { principal: { ...principal, actorRef: 'ops:person' }, request },
    ],
    [
      'SYSTEM with a local ID',
      {
        principal: { type: 'SYSTEM', actorId, actorRef: 'ops:person' },
        request,
      },
    ],
    ['SYSTEM without a ref', { principal: { type: 'SYSTEM' }, request }],
    [
      'blank SYSTEM ref',
      { principal: { type: 'SYSTEM', actorRef: ' ' }, request },
    ],
    [
      'oversized SYSTEM ref',
      { principal: { type: 'SYSTEM', actorRef: 'x'.repeat(201) }, request },
    ],
    ['WORKER without a ref', { principal: { type: 'WORKER' }, operation }],
    [
      'BOOTSTRAP without a ref',
      { principal: { type: 'BOOTSTRAP' }, operation },
    ],
    [
      'WORKER without an operation',
      { principal: { type: 'WORKER', actorRef: 'worker:name' }, request },
    ],
    [
      'BOOTSTRAP without an operation',
      { principal: { type: 'BOOTSTRAP', actorRef: 'ops:bootstrap' }, request },
    ],
    ['USER without correlation', { principal }],
    ['raw request UUID', { principal, request: requestId }],
    ['copied request object', { principal, request: { ...request } }],
    [
      'constructed without trusted factory',
      {
        principal,
        request: Reflect.construct(AuditCorrelation, ['request', requestId]),
      },
    ],
    ['operation used as a request', { principal, request: operation }],
    ['raw operation UUID', { principal, operation: operationId }],
    ['request used as an operation', { principal, operation: request }],
  ])('rejects %s', (_name, attribution) => {
    expect(() => projectAuditAttribution(attribution)).toThrow(
      'Invalid audit attribution',
    );
  });

  it('reads the server response header and rejects invalid or absent correlation', () => {
    expect(() =>
      AuditCorrelation.fromResponse({ getHeader: () => undefined }),
    ).toThrow('Missing or invalid server request ID');
    expect(() =>
      AuditCorrelation.fromResponse({ getHeader: () => 'client-value' }),
    ).toThrow('Missing or invalid server request ID');
    expect(() => AuditCorrelation.fromOperation('client-value')).toThrow(
      'Invalid audit operation ID',
    );
  });
});

const profile = {
  ...userAuditContext(actorId, request),
  eventCategory: 'BUSINESS',
  action: 'USER_PROFILE_UPDATED',
  entityType: 'user',
  entityId: actorId,
  afterValue: { changedFields: ['firstName'] },
} as const;

describe('Audit event projections', () => {
  it.each([
    [profile.action, 'BUSINESS', 'user', actorId, null, profile.afterValue],
    [
      'USER_CREATED',
      'SECURITY',
      'user',
      actorId,
      null,
      { role: RoleCode.CUSTOMER, status: UserStatus.ACTIVE },
    ],
    [
      'USER_EMAIL_UPDATED',
      'SECURITY',
      'user',
      actorId,
      null,
      { changedFields: ['email'], recoveryProtectionHours: 24 },
    ],
    [
      'USER_PHONE_UPDATED',
      'SECURITY',
      'user',
      actorId,
      null,
      { changedFields: ['phone'], workflow: 'phone_change' },
    ],
    [
      'GOVERNORATE_STATUS_CHANGED',
      'BUSINESS',
      'governorate',
      '1',
      { isActive: false },
      { isActive: true },
    ],
    [
      'DELIVERY_ZONE_CREATED',
      'BUSINESS',
      'delivery_zone',
      '2',
      null,
      { name: 'Central zone', isServiceable: false },
    ],
    [
      'DELIVERY_ZONE_STATUS_CHANGED',
      'BUSINESS',
      'delivery_zone',
      '2',
      { isServiceable: false },
      { isServiceable: true },
    ],
    [
      'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
      'BUSINESS',
      'area',
      '9223372036854775807',
      { deliveryZoneId: 2 },
      { deliveryZoneId: null },
    ],
  ] as const)(
    'preserves the allowlist for %s',
    (action, eventCategory, entityType, entityId, beforeValue, afterValue) => {
      const details = {
        action,
        eventCategory,
        entityType,
        entityId,
        afterValue,
      };
      const projection = projectAuditEvent({
        ...userAuditContext(actorId, request),
        ...details,
        ...(beforeValue === null ? {} : { beforeValue }),
      });
      expect(projection).toEqual({
        ...details,
        actorType: WorkflowActorType.USER,
        actorId,
        actorRef: null,
        requestId,
        operationId: null,
        eventVersion: 1,
        beforeValue,
        reasonCode: null,
        purposeCode: null,
      });
      expect(projection.afterValue).not.toBe(afterValue);
    },
  );

  it('can carry an additional trusted operation ID on an HTTP event', () => {
    expect(projectAuditEvent({ ...profile, operation })).toMatchObject({
      requestId,
      operationId,
    });
  });

  it.each([
    ['unknown action', { action: 'USER_CONTACT_UPDATED' }],
    ['wrong target type', { entityType: 'area' }],
    ['wrong self-service target', { entityId: requestId }],
    ['unknown category', { eventCategory: 'OTHER' }],
    ['wrong category for the action', { eventCategory: 'SECURITY' }],
    ['missing category', { eventCategory: undefined }],
    ['zero version', { eventVersion: 0 }],
    ['positive unregistered version', { eventVersion: 2 }],
    ['string version', { eventVersion: '1' }],
    ['missing version', { eventVersion: undefined }],
    [
      'HTTP event without request correlation',
      { request: undefined, operation },
    ],
    ['generic API reason', { reasonCode: 'SECURITY' }],
    [
      'physical reason on an action without reasons',
      { reasonCode: 'SECURITY_RISK' },
    ],
    ['generic API purpose', { purposeCode: 'AUDIT_REVIEW' }],
    [
      'physical purpose on a mutation without disclosures',
      { purposeCode: 'AUDIT_DETAIL_READ' },
    ],
    ['forwarded authorization', { authorization: 'Bearer redacted-fixture' }],
    [
      'arbitrary before snapshot',
      { beforeValue: { firstName: 'old fixture' } },
    ],
    [
      'contact value in a profile snapshot',
      {
        afterValue: {
          changedFields: ['firstName'],
          email: 'fixture@example.test',
        },
      },
    ],
    [
      'secret disguised as a field name',
      { afterValue: { changedFields: ['password'] } },
    ],
    [
      'secret nested within an allowlisted key',
      {
        afterValue: {
          changedFields: [{ firstName: { refreshToken: 'fixture' } }],
        },
      },
    ],
    [
      'JSON serialization override in a snapshot',
      {
        afterValue: {
          changedFields: ['firstName'],
          toJSON: () => ({ refreshToken: 'fixture' }),
        },
      },
    ],
    [
      'duplicate fields',
      { afterValue: { changedFields: ['firstName', 'firstName'] } },
    ],
    ['empty fields', { afterValue: { changedFields: [] } }],
  ])('rejects %s before persistence', (_name, data) => {
    expect(() => projectAuditEvent({ ...profile, ...data })).toThrow(
      'Invalid typed audit event',
    );
  });
});

describe('Customer disclosure Audit projections', () => {
  const context = {
    ...userAuditContext(actorId, request),
    eventCategory: 'SECURITY',
  } as const;
  const search = {
    ...context,
    action: 'CUSTOMER_CONTACT_SEARCHED',
    entityType: 'customer_contact_search',
    entityId: null,
    purposeCode: 'CUSTOMER_CONTACT_SEARCH',
    afterValue: { kind: 'EMAIL', matched: true, purpose: 'CUSTOMER_SUPPORT' },
  } as const satisfies AuditEvent;
  const reveal = {
    ...context,
    action: 'CUSTOMER_CONTACT_REVEALED',
    entityType: 'user',
    entityId: operationId,
    purposeCode: 'CUSTOMER_CONTACT_REVEAL',
    afterValue: { purpose: 'SECURITY_REVIEW' },
  } as const satisfies AuditEvent;
  const addresses = {
    ...context,
    action: 'CUSTOMER_ADDRESSES_DISCLOSED',
    entityType: 'user',
    entityId: operationId,
    purposeCode: 'CUSTOMER_ADDRESS_READ',
    afterValue: { purpose: 'CUSTOMER_SUPPORT', returnedCount: 0 },
  } as const satisfies AuditEvent;

  it.each([search, reveal, addresses])(
    'projects $action with its exact purpose and trusted attribution',
    (event) => {
      expect(projectAuditEvent(event)).toEqual({
        action: event.action,
        eventCategory: 'SECURITY',
        eventVersion: 1,
        entityType: event.entityType,
        entityId: event.entityId,
        purposeCode: event.purposeCode,
        reasonCode: null,
        beforeValue: null,
        afterValue: event.afterValue,
        actorType: WorkflowActorType.USER,
        actorId,
        actorRef: null,
        requestId,
        operationId: null,
      });
    },
  );

  it.each([
    ['search hit identity', { ...search, entityId: operationId }],
    [
      'search raw value',
      { ...search, afterValue: { ...search.afterValue, value: 'private' } },
    ],
    [
      'search masked value',
      {
        ...search,
        afterValue: { ...search.afterValue, maskedContact: 'private' },
      },
    ],
    [
      'search hash',
      {
        ...search,
        afterValue: { ...search.afterValue, fingerprint: 'private' },
      },
    ],
    [
      'search names',
      { ...search, afterValue: { ...search.afterValue, firstName: 'private' } },
    ],
    [
      'wrong search kind',
      { ...search, afterValue: { ...search.afterValue, kind: 'OTHER' } },
    ],
    [
      'wrong match flag',
      { ...search, afterValue: { ...search.afterValue, matched: 'yes' } },
    ],
    [
      'reveal email',
      { ...reveal, afterValue: { ...reveal.afterValue, email: 'private' } },
    ],
    [
      'reveal phone',
      { ...reveal, afterValue: { ...reveal.afterValue, phone: 'private' } },
    ],
    ['reveal snapshot', { ...reveal, beforeValue: { phone: 'private' } }],
    ['wrong physical code', { ...addresses, purposeCode: search.purposeCode }],
    [
      'wrong public purpose',
      {
        ...addresses,
        afterValue: { ...addresses.afterValue, purpose: 'OTHER' },
      },
    ],
    [
      'address snapshot',
      {
        ...addresses,
        afterValue: { ...addresses.afterValue, accessNotes: 'private' },
      },
    ],
    [
      'invalid count',
      {
        ...addresses,
        afterValue: { ...addresses.afterValue, returnedCount: 101 },
      },
    ],
  ])('rejects %s', (_reason, event) => {
    expect(() => projectAuditEvent(event)).toThrow('Invalid typed audit event');
  });
});

const disclosure = {
  ...userAuditContext(actorId, request),
  action: 'AUDIT_DETAILS_DISCLOSED',
  eventCategory: 'SECURITY',
  entityType: 'audit_event',
  entityId: operationId,
  purposeCode: 'AUDIT_DETAIL_READ',
  afterValue: { purpose: 'AUDIT_REVIEW' },
} as const satisfies AuditEvent;

describe('Audit detail disclosure writer', () => {
  it.each(['AUDIT_REVIEW', 'SECURITY_REVIEW'])(
    'retains public purpose %s',
    (purpose) => {
      expect(
        projectAuditEvent({ ...disclosure, afterValue: { purpose } }),
      ).toMatchObject({
        action: disclosure.action,
        actorId,
        actorType: WorkflowActorType.USER,
        requestId,
        eventCategory: 'SECURITY',
        eventVersion: 1,
        entityType: 'audit_event',
        entityId: operationId,
        purposeCode: 'AUDIT_DETAIL_READ',
        beforeValue: null,
        afterValue: { purpose },
      });
    },
  );

  it.each([
    { entityType: 'audit_logs' },
    { entityId: 'invalid' },
    { eventCategory: 'BUSINESS' },
    { eventVersion: 2 },
    { purposeCode: 'CUSTOMER_CONTACT_REVEAL' },
    { request: { id: requestId } },
    { principal: { type: 'SYSTEM', actorRef: 'system:task' } },
    { afterValue: { purpose: 'CUSTOMER_SUPPORT' } },
    { afterValue: { purpose: 'AUDIT_REVIEW', actorRef: 'private' } },
    { beforeValue: {} },
    { ipAddress: '192.0.2.1' },
  ])('rejects an invalid disclosure write %j', (override) => {
    expect(() => projectAuditEvent({ ...disclosure, ...override })).toThrow(
      'Invalid typed audit event',
    );
  });
});

function persisted(override: Partial<AuditLogEntity> = {}): AuditLogEntity {
  return {
    id: operationId,
    actorId,
    actorType: WorkflowActorType.USER,
    actorRef: null,
    action: 'USER_CREATED',
    entityType: 'user',
    entityId: actorId,
    eventCategory: 'SECURITY',
    eventVersion: 1,
    beforeValue: null,
    afterValue: { role: RoleCode.CUSTOMER, status: UserStatus.ACTIVE },
    ipAddress: null,
    reasonCode: null,
    purposeCode: null,
    operationId: null,
    requestId,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...override,
  };
}

describe('Delivery Zone creation Audit round-trip', () => {
  const zone = {
    ...userAuditContext(actorId, request),
    action: 'DELIVERY_ZONE_CREATED',
    entityType: 'delivery_zone',
    entityId: '3',
    eventCategory: 'BUSINESS',
  } as const;
  const versioned = persisted(
    projectAuditEvent({
      ...zone,
      afterValue: { name: 'Central zone', isServiceable: false },
    }),
  );

  it.each([
    ['ordinary', 'Central zone'],
    ['embedded newline', 'North\nZone'],
    ['Arabic', 'المنطقة الشمالية'],
    ['Unicode', 'Café 🧭'],
    ['maximum code-point length', '🧭'.repeat(100)],
    ['literal JSON text', '  A < B & C\t  '],
  ])(
    'preserves the %s name in version 1 and legacy details',
    (_label, name) => {
      const current = persisted(
        projectAuditEvent({
          ...zone,
          afterValue: { name, isServiceable: false },
        }),
      );
      const legacy = {
        ...current,
        eventCategory: null,
        eventVersion: null,
        requestId: null,
      };
      const changes = [
        { field: 'name', after: name },
        { field: 'isServiceable', after: 'false' },
      ];

      expect(toAuditDetails(current).changes).toEqual(changes);
      expect(toAuditDetails(legacy).changes).toEqual(changes);
    },
  );

  it.each([
    ['empty', ''],
    ['whitespace only', ' \n\t '],
    ['oversized', '🧭'.repeat(101)],
    ['NUL', 'North\u0000Zone'],
    ['unpaired surrogate', 'North\ud800Zone'],
  ])('withholds a %s name and retains valid serviceability', (_label, name) => {
    const row = persisted({
      ...versioned,
      afterValue: { name, isServiceable: true },
    });
    expect(toAuditDetails(row).changes).toEqual([
      { field: 'isServiceable', after: 'true' },
    ]);
  });

  it.each([
    ['unsupported version', { eventVersion: 2 }],
    ['wrong category', { eventCategory: 'SECURITY' }],
    ['wrong target', { entityId: 'invalid' }],
    ['unexpected before snapshot', { beforeValue: {} }],
    [
      'unexpected after field',
      { afterValue: { name: 'Zone', isServiceable: true, secret: 'private' } },
    ],
    [
      'nested name',
      { afterValue: { name: { secret: 'private' }, isServiceable: true } },
    ],
    ['non-string name', { afterValue: { name: 12, isServiceable: true } }],
    ['missing name', { afterValue: { isServiceable: true } }],
    [
      'non-boolean serviceability',
      { afterValue: { name: 'Zone', isServiceable: 'true' } },
    ],
  ] as const)('withholds changes for a %s', (_label, override) => {
    expect(toAuditDetails({ ...versioned, ...override }).changes).toEqual([]);
  });
});

it('projects an absent Audit request ID as null without adding it to the row', () => {
  const { requestId: _requestId, ...row } = persisted({
    eventCategory: null,
    eventVersion: null,
  });
  Object.freeze(row);
  expect(toAuditMetadata(row).requestId).toBeNull();
  expect(toAuditDetails(row).event.requestId).toBeNull();
  expect(Object.hasOwn(row, 'requestId')).toBe(false);
});

describe('Audit detail read projection', () => {
  it.each<[Partial<AuditLogEntity>, AuditChange[]]>([
    [
      {},
      [
        { field: 'role', after: 'CUSTOMER' },
        { field: 'status', after: 'ACTIVE' },
      ],
    ],
    [
      {
        action: 'USER_PROFILE_UPDATED',
        eventCategory: 'BUSINESS',
        afterValue: { changedFields: ['lastName', 'firstName'] },
      },
      [{ field: 'changedFields', after: 'firstName,lastName' }],
    ],
    [
      {
        action: 'USER_EMAIL_UPDATED',
        afterValue: { changedFields: ['email'], recoveryProtectionHours: 24 },
      },
      [{ field: 'changedFields', after: 'email' }],
    ],
    [
      {
        action: 'USER_PHONE_UPDATED',
        afterValue: { changedFields: ['phone'], workflow: 'phone_change' },
      },
      [{ field: 'changedFields', after: 'phone' }],
    ],
    [
      {
        action: 'GOVERNORATE_STATUS_CHANGED',
        entityType: 'governorate',
        entityId: '2',
        eventCategory: 'BUSINESS',
        beforeValue: { isActive: false },
        afterValue: { isActive: true },
      },
      [{ field: 'isActive', before: 'false', after: 'true' }],
    ],
    [
      {
        action: 'DELIVERY_ZONE_CREATED',
        entityType: 'delivery_zone',
        entityId: '3',
        eventCategory: 'BUSINESS',
        afterValue: { name: 'Zone A', isServiceable: false },
      },
      [
        { field: 'name', after: 'Zone A' },
        { field: 'isServiceable', after: 'false' },
      ],
    ],
    [
      {
        action: 'DELIVERY_ZONE_STATUS_CHANGED',
        entityType: 'delivery_zone',
        entityId: '3',
        eventCategory: 'BUSINESS',
        beforeValue: { isServiceable: true },
        afterValue: { isServiceable: false },
      },
      [{ field: 'isServiceable', before: 'true', after: 'false' }],
    ],
    [
      {
        action: 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED',
        entityType: 'area',
        entityId: '9223372036854775807',
        eventCategory: 'BUSINESS',
        beforeValue: { deliveryZoneId: 2147483647 },
        afterValue: { deliveryZoneId: null },
      },
      [{ field: 'deliveryZoneId', before: '2147483647', after: null }],
    ],
  ])(
    'projects approved legacy and version 1 changes from %j',
    (override, changes) => {
      expect(toAuditDetails(persisted(override)).changes).toEqual(changes);
      const historical = toAuditDetails(
        persisted({
          ...override,
          eventCategory: null,
          eventVersion: null,
          requestId: null,
        }),
      );
      expect(historical.event).toMatchObject({
        category: null,
        eventVersion: null,
        requestId: null,
        operationId: null,
      });
      expect(historical.changes).toEqual(changes);
    },
  );

  it.each<[Partial<AuditLogEntity>, string, AuditChange[]]>([
    [
      {
        action: 'CUSTOMER_CONTACT_SEARCHED',
        entityType: 'customer_contact_search',
        entityId: null,
        purposeCode: 'CUSTOMER_CONTACT_SEARCH',
        afterValue: {
          kind: 'PHONE',
          matched: false,
          purpose: 'CUSTOMER_SUPPORT',
        },
      },
      'CUSTOMER_SUPPORT',
      [
        { field: 'searchKind', after: 'PHONE' },
        { field: 'matched', after: 'false' },
      ],
    ],
    [
      {
        action: 'CUSTOMER_CONTACT_REVEALED',
        entityId: requestId,
        purposeCode: 'CUSTOMER_CONTACT_REVEAL',
        afterValue: { purpose: 'SECURITY_REVIEW' },
      },
      'SECURITY_REVIEW',
      [],
    ],
    [
      {
        action: 'CUSTOMER_ADDRESSES_DISCLOSED',
        entityId: requestId,
        purposeCode: 'CUSTOMER_ADDRESS_READ',
        afterValue: { purpose: 'CUSTOMER_SUPPORT', returnedCount: 0 },
      },
      'CUSTOMER_SUPPORT',
      [{ field: 'resultCount', after: '0' }],
    ],
    [projectAuditEvent(disclosure), 'AUDIT_REVIEW', []],
  ])(
    'projects validated public purpose and allowlisted changes from %j',
    (override, purpose, changes) => {
      const details = toAuditDetails(persisted(override));
      expect(details.purposeCode).toBe(purpose);
      expect(details.changes).toEqual([
        { field: 'purpose', after: purpose },
        ...changes,
      ]);
      expect(
        toAuditDetails(persisted({ ...override, purposeCode: null })).changes,
      ).toEqual([]);
    },
  );

  it.each<Partial<AuditLogEntity>>([
    { action: 'UNKNOWN_ACTION', eventCategory: null, eventVersion: null },
    { eventVersion: 999 },
    { requestId: 'caller-input' },
    { eventCategory: 'BUSINESS' },
    { beforeValue: [] },
    { afterValue: ['private'] },
    { afterValue: { role: { credential: 'private' }, status: 'ACTIVE' } },
    { afterValue: { role: 'CUSTOMER', status: 'ACTIVE', email: 'private' } },
    { entityId: requestId },
    { actorId: null },
    { entityType: 'wrong_type' },
    {
      action: 'USER_PROFILE_UPDATED',
      eventCategory: 'BUSINESS',
      afterValue: { changedFields: ['password'] },
    },
    {
      action: 'USER_PROFILE_UPDATED',
      eventCategory: 'BUSINESS',
      afterValue: { changedFields: ['firstName', 'firstName'] },
    },
    {
      action: 'CUSTOMER_ADDRESSES_DISCLOSED',
      purposeCode: 'CUSTOMER_ADDRESS_READ',
      afterValue: { returnedCount: 101, purpose: 'SECURITY_REVIEW' },
    },
    {
      action: 'CUSTOMER_CONTACT_REVEALED',
      purposeCode: 'CUSTOMER_CONTACT_REVEAL',
      afterValue: { purpose: 'AUDIT_REVIEW' },
    },
    {
      ...projectAuditEvent(disclosure),
      eventVersion: null,
      eventCategory: null,
    },
    { ...projectAuditEvent(disclosure), beforeValue: { private: 'snapshot' } },
    { ...projectAuditEvent(disclosure), purposeCode: 'CUSTOMER_ADDRESS_READ' },
    {
      ...projectAuditEvent(disclosure),
      afterValue: { purpose: 'AUDIT_REVIEW', accessToken: 'private' },
    },
    {
      action: 'ADMIN_RECOVERY_APPROVED',
      actorType: WorkflowActorType.SYSTEM,
      actorId: null,
      afterValue: { outcome: 'APPROVED' },
    },
    {
      action: 'UNKNOWN_SYSTEM',
      actorType: WorkflowActorType.SYSTEM,
      actorId: null,
      afterValue: { actorRef: 'private' },
    },
  ])('retains metadata and withholds unverified detail for %j', (override) => {
    const row = persisted({
      reasonCode: 'SECURITY_RISK',
      actorRef: 'private',
      ipAddress: '192.0.2.10',
      ...override,
    });
    expect(toAuditDetails(row)).toEqual({
      event: {
        id: operationId,
        action: row.action,
        category: row.eventCategory,
        eventVersion: row.eventVersion,
        actorType: row.actorType,
        actorId: row.actorId,
        entityType: row.entityType,
        entityId: row.entityId,
        requestId: row.requestId === 'caller-input' ? null : row.requestId,
        operationId: row.operationId,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      actorRef: null,
      reasonCode: null,
      purposeCode: null,
      changes: [],
    });
  });

  it('withholds unverified reason and actor reference even with a valid change', () => {
    const detail = toAuditDetails(
      persisted({ actorRef: 'system:unknown', reasonCode: 'ROLE_CHANGE' }),
    );
    expect(detail).toMatchObject({
      actorRef: null,
      reasonCode: null,
      changes: [
        { field: 'role', after: 'CUSTOMER' },
        { field: 'status', after: 'ACTIVE' },
      ],
    });
  });
});

describe('Delivery Zone rename Audit round-trip', () => {
  const rename = {
    ...userAuditContext(actorId, request),
    action: 'DELIVERY_ZONE_RENAMED',
    eventCategory: 'BUSINESS',
    entityType: 'delivery_zone',
    entityId: '3',
    beforeValue: { name: 'North\nZone' },
    afterValue: { name: '\u062f\u0645\u0634\u0642\n\u{1F4E6}' },
  } as const satisfies AuditEvent;

  it('exposes only the safely representable before/after name', () => {
    const row = persisted(projectAuditEvent(rename));
    const details = toAuditDetails(row);
    expect(details.event).toMatchObject({
      action: rename.action,
      actorId,
      actorType: WorkflowActorType.USER,
      requestId,
      category: 'BUSINESS',
      eventVersion: 1,
      entityType: 'delivery_zone',
      entityId: '3',
    });
    expect(details).toMatchObject({
      reasonCode: null,
      purposeCode: null,
      changes: [
        {
          field: 'name',
          before: rename.beforeValue.name,
          after: rename.afterValue.name,
        },
      ],
    });
  });

  it.each([
    { beforeValue: { name: 'old', isServiceable: true } },
    { afterValue: { name: { secret: 'private' } } },
    { afterValue: { name: 'bad\u0000name' } },
    { beforeValue: { name: 'bad\ud800name' } },
    { afterValue: { name: '\u{1F4E6}'.repeat(101) } },
    { eventCategory: 'SECURITY' },
    { eventVersion: 2 },
    { entityId: 'invalid' },
  ])('rejects invalid writes and withholds invalid reads (%#)', (override) => {
    expect(() => projectAuditEvent({ ...rename, ...override })).toThrow(
      'Invalid typed audit event',
    );
    const row = {
      ...persisted(projectAuditEvent(rename)),
      ...override,
    } as AuditLogEntity;
    expect(toAuditDetails(row).changes).toEqual([]);
  });

  it('withholds unversioned historical rows carrying the new action label', () => {
    const row = persisted({
      ...projectAuditEvent(rename),
      eventVersion: null,
      eventCategory: null,
    });
    expect(toAuditDetails(row).changes).toEqual([]);
  });
});

describe('Catalog audit writer and reader', () => {
  it('preserves legacy Catalog action names and exposes only safe change details', () => {
    const historical = {
      eventCategory: null,
      eventVersion: null,
      purposeCode: null,
      entityId: '7',
    };
    const component = toAuditDetails(
      persisted({
        ...historical,
        action: 'CATALOG_SERVICE_COMPONENT_UPDATED',
        entityType: 'service_component',
        afterValue: {
          description: 'private content',
          reason: 'private explanation',
        },
      }),
    );
    expect(component.event.action).toBe('CATALOG_SERVICE_COMPONENT_UPDATED');
    expect(component.changes).toEqual([
      { field: 'changedFields', after: 'description' },
    ]);
    const cover = toAuditDetails(
      persisted({
        ...historical,
        action: 'CATALOG_PACKAGE_IMAGE_CHANGED',
        entityType: 'package',
        beforeValue: { imageFileId: actorId },
        afterValue: { imageFileId: null, reason: 'private explanation' },
      }),
    );
    expect(cover.event.action).toBe('CATALOG_PACKAGE_IMAGE_CHANGED');
    expect(cover.changes).toEqual([
      { field: 'imageFileId', before: actorId, after: null },
    ]);
  });
  const cover = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const service = {
    action: 'CATALOG_SERVICE_UPDATED',
    entityType: 'service',
    entityId: '1',
    afterValue: {
      changedFields: ['isActive', 'nameEn', 'imageFileId'],
      isActive: false,
      imageFileId: cover,
    },
  } satisfies CatalogAuditChange;
  const component = {
    action: 'CATALOG_COMPONENT_UPDATED',
    entityType: 'service_component',
    entityId: '2',
    afterValue: { changedFields: ['description', 'nameAr'] },
  } satisfies CatalogAuditChange;
  const pkg = {
    action: 'CATALOG_PACKAGE_UPDATED',
    entityType: 'package',
    entityId: '3',
    afterValue: {
      changedFields: ['imageFileId', 'displayOrder'],
      imageFileId: null,
    },
  } satisfies CatalogAuditChange;

  it.each([
    [
      service,
      [
        { field: 'changedFields', after: 'imageFileId,isActive,nameEn' },
        { field: 'isActive', after: 'false' },
        { field: 'imageFileId', after: cover },
      ],
    ],
    [component, [{ field: 'changedFields', after: 'description,nameAr' }]],
    [
      pkg,
      [
        { field: 'changedFields', after: 'displayOrder,imageFileId' },
        { field: 'imageFileId', after: null },
      ],
    ],
  ] as const)(
    'round-trips the real adapter and Audit insert projection (%#)',
    async (change, changes) => {
      const insert = vi.fn();
      const manager = {
        insert,
        queryRunner: { isTransactionActive: true },
      } as unknown as EntityManager;
      await new CatalogAuditAdapter(new AuditService()).recordCatalogChange(
        manager,
        { actorId, request },
        change,
      );
      expect(insert).toHaveBeenCalledExactlyOnceWith(AuditLogEntity, {
        ...change,
        actorType: WorkflowActorType.USER,
        actorId,
        actorRef: null,
        eventCategory: 'BUSINESS',
        eventVersion: 1,
        requestId,
        operationId: null,
        purposeCode: null,
        reasonCode: null,
        beforeValue: null,
        createdAt: expect.any(Function),
      });
      const details = toAuditDetails(
        persisted({ ...insert.mock.calls[0][1], createdAt: new Date() }),
      );
      expect(details.event).toMatchObject({
        action: change.action,
        actorType: WorkflowActorType.USER,
        actorId,
        requestId,
        category: 'BUSINESS',
        eventVersion: 1,
        entityType: change.entityType,
        entityId: change.entityId,
      });
      expect(details.changes).toEqual(changes);
    },
  );

  const typedPackage = {
    ...pkg,
    ...userAuditContext(actorId, request),
    eventCategory: 'BUSINESS',
  } as const;
  it.each([
    { afterValue: { changedFields: ['minAreaM2'] } },
    { afterValue: { changedFields: ['nameEn', 'nameEn'] } },
    { afterValue: { changedFields: ['nameEn'], nameEn: 'Raw name' } },
    { afterValue: { changedFields: ['nameEn'], reason: 'Free text' } },
    {
      afterValue: { changedFields: ['nameEn'], provider: { token: 'private' } },
    },
    { afterValue: { changedFields: ['nameEn'], price: 10 } },
    { afterValue: { changedFields: ['isActive'] } },
    {
      afterValue: {
        changedFields: ['imageFileId'],
        imageFileId: 'https://example.test/?token=private',
      },
    },
    { afterValue: { changedFields: ['nameEn'], imageFileId: null } },
    { beforeValue: { imageFileId: cover } },
    { entityId: '2147483648' },
    { entityType: 'service' },
    { eventVersion: 2 },
    { eventCategory: 'SECURITY' },
  ])(
    'rejects unsafe typed input and withholds malformed persisted changes (%#)',
    (override) => {
      expect(() => projectAuditEvent({ ...typedPackage, ...override })).toThrow(
        'Invalid typed audit event',
      );
      expect(
        toAuditDetails(
          persisted({
            ...projectAuditEvent(typedPackage),
            ...override,
          } as Partial<AuditLogEntity>),
        ).changes,
      ).toEqual([]);
    },
  );

  it('withholds unversioned Catalog history and invalid request correlation', () => {
    const row = projectAuditEvent(typedPackage);
    expect(
      toAuditDetails(
        persisted({ ...row, eventVersion: null, eventCategory: null }),
      ).changes,
    ).toEqual([]);
    const invalid = toAuditDetails(
      persisted({ ...row, requestId: 'caller-controlled' }),
    );
    expect(invalid.event.requestId).toBeNull();
    expect(invalid.changes).toEqual([]);
  });

  it('withholds cover fields from component events', () => {
    const event = {
      ...component,
      ...userAuditContext(actorId, request),
      eventCategory: 'BUSINESS',
    } as const;
    const afterValue = { changedFields: ['imageFileId'], imageFileId: cover };
    expect(() => projectAuditEvent({ ...event, afterValue })).toThrow(
      'Invalid typed audit event',
    );
    expect(
      toAuditDetails(persisted({ ...projectAuditEvent(event), afterValue }))
        .changes,
    ).toEqual([]);
  });
});

describe('ORD-01 recovery Audit round-trip', () => {
  const orderId = '00000000-0000-4000-8000-0000000000a1';
  const quoteId = '00000000-0000-4000-8000-0000000000a2';
  const order = {
    id: orderId,
    orderNumber: 'ORD-000042',
    serviceId: 3,
    packageId: null,
  };
  const recovered = {
    ...userAuditContext(actorId, request),
    action: 'ORDER_RECOVERED_FOR_RESCHEDULING',
    entityType: 'order',
    entityId: orderId,
    eventCategory: 'BUSINESS',
    beforeValue: { ...order, status: 'AWAITING_APPROVAL', version: 6 },
    afterValue: { ...order, status: 'DRAFT', version: 7 },
  } as const;
  const withdrawn = {
    ...userAuditContext(actorId, request),
    action: 'QUOTE_WITHDRAWN_FOR_RESCHEDULING',
    entityType: 'quote',
    entityId: quoteId,
    eventCategory: 'BUSINESS',
    beforeValue: { status: 'ACTIVE' },
    afterValue: {
      quoteNo: 1,
      status: 'SUPERSEDED',
      reason: 'APPOINTMENT_EXPIRED',
    },
  } as const;

  it('projects the order and quote status changes', () => {
    expect(
      toAuditDetails(persisted(projectAuditEvent(recovered))).changes,
    ).toEqual([
      { field: 'status', before: 'AWAITING_APPROVAL', after: 'DRAFT' },
    ]);
    expect(
      toAuditDetails(persisted(projectAuditEvent(withdrawn))).changes,
    ).toEqual([{ field: 'status', before: 'ACTIVE', after: 'SUPERSEDED' }]);
  });

  it.each([
    [
      'a non-DRAFT recovery target',
      {
        ...recovered,
        afterValue: { ...recovered.afterValue, status: 'CONFIRMED' },
      },
    ],
    [
      'a recovery from DRAFT',
      {
        ...recovered,
        beforeValue: { ...recovered.beforeValue, status: 'DRAFT' },
      },
    ],
    [
      'an ACCEPTED withdrawal',
      {
        ...withdrawn,
        afterValue: { ...withdrawn.afterValue, status: 'ACCEPTED' },
      },
    ],
    [
      'an unapproved reason',
      {
        ...withdrawn,
        afterValue: { ...withdrawn.afterValue, reason: 'OTHER' },
      },
    ],
    [
      'an extra field',
      {
        ...withdrawn,
        afterValue: { ...withdrawn.afterValue, total: '1.0000' },
      },
    ],
  ])('rejects %s', (_label, event) => {
    expect(() => projectAuditEvent(event)).toThrow('Invalid typed audit event');
  });
});
