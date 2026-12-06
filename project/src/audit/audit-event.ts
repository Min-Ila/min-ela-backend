import type { Response } from 'express';
import { z } from 'zod';

import { requireServerRequestId } from '../common/require-server-request-id.js';
import { WorkflowActorType } from './audit-log.entity.js';

export type AuditCategory = 'BUSINESS' | 'SECURITY';

export type AuditReasonCode =
  | 'SECURITY_RISK'
  | 'POLICY_VIOLATION'
  | 'EMPLOYMENT_ENDED'
  | 'STAFF_REACTIVATION'
  | 'ACCOUNT_STATUS_CHANGE'
  | 'ROLE_CHANGE'
  | 'ASSIGNMENT_CHANGE'
  | 'ELIGIBILITY_CHANGE'
  | 'INVITATION_REVOCATION'
  | 'INVITATION_REISSUE'
  | 'BOOTSTRAP_SUPERSESSION'
  | 'PROVIDER_DRIFT'
  | 'EMERGENCY_RECOVERY'
  | 'FILE_MODERATION'
  | 'CATALOG_CHANGE'
  | 'REFERENCE_CHANGE';

export type AuditPurposeCode =
  | 'CUSTOMER_CONTACT_SEARCH'
  | 'CUSTOMER_CONTACT_REVEAL'
  | 'CUSTOMER_ADDRESS_READ'
  | 'AUDIT_DETAIL_READ';

export const customerDisclosurePurposes = [
  'CUSTOMER_SUPPORT',
  'SECURITY_REVIEW',
] as const;

export const auditDisclosurePurposes = [
  'AUDIT_REVIEW',
  'SECURITY_REVIEW',
] as const;
export const warehouseEligibilityReasons = [
  'SECURITY',
  'POLICY',
  'EMPLOYMENT',
  'DATA_CORRECTION',
  'OPERATIONS',
] as const;
export const auditEventTarget = 'audit_event';

export const staffInvitationReasons = [
  'SECURITY',
  'POLICY',
  'EMPLOYMENT',
  'DATA_CORRECTION',
  'OPERATIONS',
] as const;

export function isSafeAuditDeliveryZoneName(name: string): boolean {
  return (
    name.trim().length > 0 &&
    Array.from(name).length <= 100 &&
    !name.includes('\u0000') &&
    !/\p{Cs}/u.test(name)
  );
}

type CorrelationKind = 'request' | 'operation';

export class AuditCorrelation<Kind extends CorrelationKind> {
  static readonly #issued = new WeakSet<object>();
  readonly #kind: Kind;

  private constructor(
    kind: Kind,
    readonly id: string,
  ) {
    this.#kind = kind;
    Object.freeze(this);
  }

  static fromResponse(
    response: Pick<Response, 'getHeader'>,
  ): AuditCorrelation<'request'> {
    return AuditCorrelation.fromTrustedRequestId(
      requireServerRequestId(response),
    );
  }

  /** Rebrand an ID already issued by server middleware at an internal port. */
  static fromTrustedRequestId(requestId: string): AuditCorrelation<'request'> {
    if (!z.uuidv4().safeParse(requestId).success)
      throw new Error('Invalid server request ID for audit');
    const correlation = new AuditCorrelation('request', requestId);
    AuditCorrelation.#issued.add(correlation);
    return correlation;
  }

  // Future operational writers supply the ID from their verified execution context.
  static fromOperation(operationId: string): AuditCorrelation<'operation'> {
    const parsed = z.uuid().safeParse(operationId);
    if (!parsed.success) throw new Error('Invalid audit operation ID');

    const correlation = new AuditCorrelation('operation', parsed.data);
    AuditCorrelation.#issued.add(correlation);
    return correlation;
  }

  static is<Kind extends CorrelationKind>(
    value: unknown,
    kind: Kind,
  ): value is AuditCorrelation<Kind> {
    return (
      value instanceof AuditCorrelation &&
      AuditCorrelation.#issued.has(value) &&
      value.#kind === kind
    );
  }
}

export type AuditRequest = AuditCorrelation<'request'>;

export interface AuditContext {
  actorId: string;
  request: AuditRequest;
}

export const auditRequestSchema = z.custom<AuditRequest>((request) =>
  AuditCorrelation.is(request, 'request'),
);
export const auditOperationSchema = z.custom<AuditCorrelation<'operation'>>(
  (operation) => AuditCorrelation.is(operation, 'operation'),
);

export const auditUserPrincipalSchema = z.strictObject({
  type: z.literal(WorkflowActorType.USER),
  actorId: z.uuid(),
});

const auditOperationalPrincipalSchema = z.strictObject({
  type: z.enum([
    WorkflowActorType.SYSTEM,
    WorkflowActorType.WORKER,
    WorkflowActorType.BOOTSTRAP,
  ]),
  actorRef: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
});

const auditAttributionSchema = z
  .strictObject({
    principal: z.union([
      auditUserPrincipalSchema,
      auditOperationalPrincipalSchema,
    ]),
    request: auditRequestSchema.optional(),
    operation: auditOperationSchema.optional(),
  })
  .refine(({ principal, request, operation }) => {
    switch (principal.type) {
      case WorkflowActorType.WORKER:
      case WorkflowActorType.BOOTSTRAP:
        return operation !== undefined;
      case WorkflowActorType.USER:
      case WorkflowActorType.SYSTEM:
        return request !== undefined || operation !== undefined;
    }
  });

export type AuditPrincipal = z.infer<
  typeof auditAttributionSchema
>['principal'];

export function projectAuditAttribution(attribution: unknown) {
  const result = auditAttributionSchema.safeParse(attribution);
  if (!result.success) throw new Error('Invalid audit attribution');

  const { principal, request, operation } = result.data;
  return {
    actorType: principal.type,
    actorId:
      principal.type === WorkflowActorType.USER ? principal.actorId : null,
    actorRef:
      principal.type === WorkflowActorType.USER ? null : principal.actorRef,
    requestId: request?.id ?? null,
    operationId: operation?.id ?? null,
  };
}

export function userAuditContext(actorId: string, request: AuditRequest) {
  return {
    principal: { type: WorkflowActorType.USER, actorId } as const,
    request,
    eventVersion: 1 as const,
  };
}

/** Internal operational attribution; never built from an HTTP DTO. */
export function assessmentSystemAuditContext(operationId: string) {
  return {
    principal: {
      type: WorkflowActorType.SYSTEM,
      actorRef: 'development-assessment',
    } as const,
    operation: AuditCorrelation.fromOperation(operationId),
    eventVersion: 1 as const,
  };
}

export function demoExecutionSystemAuditContext(operationId: string) {
  return {
    principal: {
      type: WorkflowActorType.SYSTEM,
      actorRef: 'development-order-execution',
    } as const,
    operation: AuditCorrelation.fromOperation(operationId),
    eventVersion: 1 as const,
  };
}

export const catalogComponentFields = [
  'nameAr',
  'nameEn',
  'description',
] as const;
export const catalogCoverFields = [
  ...catalogComponentFields,
  'displayOrder',
  'isActive',
  'imageFileId',
] as const;

const catalogId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((id) => Number(id) <= 2_147_483_647);

function changedCatalogFields<const Field extends string>(
  fields: readonly [Field, ...Field[]],
) {
  return z
    .array(z.enum(fields))
    .min(1)
    .max(fields.length)
    .refine((changed) => new Set(changed).size === changed.length);
}

const catalogCoverSnapshot = z
  .strictObject({
    changedFields: changedCatalogFields(catalogCoverFields),
    isActive: z.boolean().optional(),
    imageFileId: z.uuid().nullable().optional(),
  })
  .refine(
    ({ changedFields, isActive, imageFileId }) =>
      changedFields.includes('isActive') === (isActive !== undefined) &&
      changedFields.includes('imageFileId') === (imageFileId !== undefined),
  );

export const catalogServiceAudit = z.strictObject({
  action: z.literal('CATALOG_SERVICE_UPDATED'),
  entityType: z.literal('service'),
  entityId: catalogId,
  afterValue: catalogCoverSnapshot,
});
export const catalogComponentAudit = z.strictObject({
  action: z.literal('CATALOG_COMPONENT_UPDATED'),
  entityType: z.literal('service_component'),
  entityId: catalogId,
  afterValue: z.strictObject({
    changedFields: changedCatalogFields(catalogComponentFields),
  }),
});
export const catalogPackageAudit = z.strictObject({
  action: z.literal('CATALOG_PACKAGE_UPDATED'),
  entityType: z.literal('package'),
  entityId: catalogId,
  afterValue: catalogCoverSnapshot,
});

export const catalogAuditPayload = z.discriminatedUnion('action', [
  catalogServiceAudit,
  catalogComponentAudit,
  catalogPackageAudit,
]);
