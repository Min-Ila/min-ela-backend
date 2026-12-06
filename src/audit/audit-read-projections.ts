import { z } from 'zod';
import { CatalogImagePurpose } from '../modules/files/constants/catalog-image-policy.js';

import { RoleCode } from '../roles/role-code.enum.js';
import { UserStatus } from '../users/user-status.enum.js';
import {
  auditDisclosurePurposes,
  auditEventTarget,
  catalogAuditPayload,
  customerDisclosurePurposes,
  isSafeAuditDeliveryZoneName,
  staffInvitationReasons,
  warehouseEligibilityReasons,
} from './audit-event.js';
import { WorkflowActorType, type AuditLogEntity } from './audit-log.entity.js';
import {
  draftAudit,
  orderQuoteIssuedAudit,
  orderAssessmentRequestedAudit,
  orderAssessmentQuoteIssuedAudit,
  orderConfirmedAudit,
  orderDemoExecutionAudit,
  priceRateCreatedAudit,
  priceRateReplacedAudit,
  quoteIssuedAudit,
  assessmentQuoteIssuedAudit,
  quoteRejectedAudit,
  quoteAcceptedAudit,
  orderRecoveredForReschedulingAudit,
  quoteWithdrawnForReschedulingAudit,
} from './commerce-audit.js';
import type {
  AuditChange,
  AuditDetails,
  AuditMetadata,
} from './dto/admin-audit.dto.js';

type MetadataRow = Pick<
  AuditLogEntity,
  | 'id'
  | 'action'
  | 'eventCategory'
  | 'eventVersion'
  | 'actorType'
  | 'actorId'
  | 'entityType'
  | 'entityId'
  | 'operationId'
  | 'createdAt'
> & {
  requestId?: AuditLogEntity['requestId'];
  actorRef?: AuditLogEntity['actorRef'];
};
type DetailRow = MetadataRow &
  Pick<AuditLogEntity, 'beforeValue' | 'afterValue' | 'purposeCode'> &
  Partial<Pick<AuditLogEntity, 'reasonCode'>>;

const requestIdSchema = z.uuidv4();

function recoveryAttribution(row: MetadataRow) {
  if (
    row.actorType !== WorkflowActorType.SYSTEM ||
    row.actorId !== null ||
    row.eventCategory !== 'SECURITY' ||
    row.eventVersion !== 1 ||
    row.entityType !== 'user' ||
    !z.uuid().safeParse(row.entityId).success ||
    !z.uuid().safeParse(row.operationId).success
  )
    return;
  if (
    row.action === 'ADMIN_RECOVERY_APPROVED' &&
    /^recovery-approver:[A-Za-z0-9][A-Za-z0-9._:/-]{0,150}$/.test(
      row.actorRef ?? '',
    )
  )
    return {
      type: 'RECOVERY_APPROVER',
      ref: row.actorRef!.slice('recovery-approver:'.length),
    } as const;
  if (
    row.action === 'ADMIN_RECOVERY_EXECUTED' &&
    /^recovery-executor:[A-Za-z0-9][A-Za-z0-9._:/-]{0,150}$/.test(
      row.actorRef ?? '',
    )
  )
    return {
      type: 'RECOVERY_EXECUTOR',
      ref: row.actorRef!.slice('recovery-executor:'.length),
    } as const;
}

export function toAuditMetadata(row: MetadataRow): AuditMetadata {
  const requestId = requestIdSchema.safeParse(row.requestId);
  return {
    id: row.id,
    action: row.action,
    category: row.eventCategory,
    eventVersion: row.eventVersion,
    actorType: recoveryAttribution(row)?.type ?? row.actorType,
    actorId: row.actorId,
    entityType: row.entityType,
    entityId: row.entityId,
    requestId: requestId.success ? requestId.data : null,
    operationId: row.operationId,
    createdAt: row.createdAt.toISOString(),
  };
}

const uuid = z.uuid();
const int32Id = z.int().min(1).max(2_147_483_647);
const int32IdText = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((id) => Number(id) <= 2_147_483_647);
const bigintIdText = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((id) => id.length < 19 || id <= '9223372036854775807');
const user = { entityType: z.literal('user'), entityId: uuid };
const zone = { entityType: z.literal('delivery_zone'), entityId: int32IdText };
const active = z.strictObject({ isActive: z.boolean() });
const serviceable = z.strictObject({ isServiceable: z.boolean() });
const assignment = z.strictObject({ deliveryZoneId: int32Id.nullable() });
const customerPurpose = z.enum(customerDisclosurePurposes);
const eligibility = z.strictObject({ isStaffAssignmentEligible: z.boolean() });
const fileActions = z.enum([
  'FILE_UPLOAD_RESERVED',
  'FILE_UPLOAD_CONFIRMED',
  'FILE_SCAN_RESOLVED',
  'FILE_RECONCILIATION_REVIEW',
  'FILE_DELETED',
]);
const fileSnapshot = z.strictObject({
  purpose: z.enum(CatalogImagePurpose),
  status: z.enum(['PENDING', 'READY', 'REJECTED', 'DELETED']),
});
const providerSnapshot = z.strictObject({
  status: z.enum(['SUCCEEDED', 'SUPERSEDED', 'REVIEW']),
  outcome: z.enum([
    'CONFIRMED',
    'STALE_INTENT',
    'AMBIGUOUS',
    'ATTEMPTS_EXHAUSTED',
    'LEASE_EXPIRED',
    'UNSAFE_PREDECESSOR',
  ]),
});

function batchDetails(row: DetailRow, details: AuditDetails) {
  if (
    row.eventVersion !== 1 ||
    row.purposeCode !== null ||
    !uuid.safeParse(row.entityId).success
  )
    return;
  const user =
    row.actorType === WorkflowActorType.USER &&
    uuid.safeParse(row.actorId).success;
  const worker =
    row.actorType === WorkflowActorType.WORKER && row.actorId === null;
  const correlated = uuid.safeParse(row.operationId).success;
  if (
    row.entityType === 'warehouse' &&
    row.eventCategory === 'BUSINESS' &&
    user &&
    details.event.requestId
  ) {
    if (row.action === 'WAREHOUSE_CREATED' && row.beforeValue === null) {
      const snapshot = eligibility
        .extend({ isActive: z.boolean() })
        .safeParse(row.afterValue);
      if (snapshot.success)
        return [
          after('isActive', snapshot.data.isActive),
          after(
            'isStaffAssignmentEligible',
            snapshot.data.isStaffAssignmentEligible,
          ),
        ];
    }
    if (
      row.action === 'WAREHOUSE_DESCRIPTION_UPDATED' &&
      row.beforeValue === null
    ) {
      const snapshot = z
        .strictObject({
          changedFields: z
            .array(z.enum(['name', 'addressLine']))
            .min(1)
            .max(2)
            .refine((fields) => new Set(fields).size === fields.length),
        })
        .safeParse(row.afterValue);
      if (snapshot.success)
        return [
          after(
            'changedFields',
            [...snapshot.data.changedFields].sort().join(','),
          ),
        ];
    }
    if (
      row.action === 'WAREHOUSE_ELIGIBILITY_CHANGED' &&
      row.reasonCode === 'ELIGIBILITY_CHANGE'
    ) {
      const before = eligibility.safeParse(row.beforeValue);
      const next = eligibility
        .extend({ reason: z.enum(warehouseEligibilityReasons) })
        .safeParse(row.afterValue);
      if (before.success && next.success) {
        details.reasonCode = next.data.reason;
        return [
          change(
            'isStaffAssignmentEligible',
            before.data.isStaffAssignmentEligible,
            next.data.isStaffAssignmentEligible,
          ),
        ];
      }
    }
    return [];
  }
  if (row.entityType === 'user' && row.eventCategory === 'SECURITY') {
    const reason = z.enum(staffInvitationReasons);
    const count = z.int().min(0);
    const status = z.strictObject({ status: z.enum(UserStatus) });
    const workState = z.enum([
      'NONE',
      'QUEUED',
      'RUNNING',
      'CONFIRMED',
      'RETRY_SCHEDULED',
      'FAILED',
      'REVIEW_REQUIRED',
    ]);
    const staffRole = z.enum([
      RoleCode.ADMIN,
      RoleCode.OPERATIONS,
      RoleCode.INVENTORY,
      RoleCode.FIELD_TEAM_LEADER,
    ]);
    if (
      user &&
      details.event.requestId &&
      row.action === 'STAFF_ROLE_CHANGED' &&
      row.reasonCode === 'ROLE_CHANGE'
    ) {
      const snapshot = z.strictObject({ role: staffRole });
      const old = snapshot.safeParse(row.beforeValue);
      const next = snapshot
        .extend({ reason, revokedCount: count })
        .safeParse(row.afterValue);
      if (!old.success || !next.success) return [];
      details.reasonCode = next.data.reason;
      return [
        change('role', old.data.role, next.data.role),
        after('revokedCount', next.data.revokedCount),
      ];
    }
    if (
      user &&
      details.event.requestId &&
      row.action === 'STAFF_WAREHOUSE_CHANGED' &&
      row.reasonCode === 'ASSIGNMENT_CHANGE'
    ) {
      const snapshot = z.strictObject({ warehouseId: uuid.nullable() });
      const old = snapshot.safeParse(row.beforeValue);
      const next = snapshot
        .extend({ reason, revokedCount: count })
        .safeParse(row.afterValue);
      if (!old.success || !next.success) return [];
      details.reasonCode = next.data.reason;
      return [
        change('warehouseId', old.data.warehouseId, next.data.warehouseId),
        after('revokedCount', next.data.revokedCount),
      ];
    }
    if (
      user &&
      details.event.requestId &&
      [
        'ACCOUNT_SUSPENDED',
        'ACCOUNT_DEACTIVATED',
        'STAFF_REACTIVATION_REQUESTED',
      ].includes(row.action)
    ) {
      const old = status.safeParse(row.beforeValue);
      const next = status
        .extend({ reason, revokedCount: count, workState })
        .safeParse(row.afterValue);
      if (!old.success || !next.success) return [];
      details.reasonCode = next.data.reason;
      return [
        change('status', old.data.status, next.data.status),
        after('workState', next.data.workState),
        after('revokedCount', next.data.revokedCount),
      ];
    }
    if (worker && correlated && row.action === 'STAFF_REACTIVATED') {
      const old = status.safeParse(row.beforeValue);
      const next = status
        .extend({ revokedCount: count, workState: z.literal('CONFIRMED') })
        .safeParse(row.afterValue);
      if (!old.success || !next.success) return [];
      return [
        change('status', old.data.status, next.data.status),
        after('workState', next.data.workState),
        after('revokedCount', next.data.revokedCount),
      ];
    }
    const recovery = recoveryAttribution(row);
    const recoveryUser =
      user &&
      row.actorId === row.entityId &&
      row.action === 'ADMIN_RECOVERY_REENROLLED';
    if (correlated && row.beforeValue === null && (recovery || recoveryUser)) {
      const stage =
        recovery?.type === 'RECOVERY_APPROVER'
          ? 'APPROVED'
          : recovery
            ? 'HOLD'
            : 'CONFIRMED';
      const snapshot = z.strictObject({
        recoveryMarkerId: uuid,
        outcome: z.literal(stage),
      });
      const next = (
        stage === 'HOLD' ? snapshot.extend({ revokedCount: count }) : snapshot
      ).safeParse(row.afterValue);
      if (!next.success || next.data.recoveryMarkerId !== row.operationId)
        return [];
      details.actorRef = recovery?.ref ?? null;
      if (recovery) details.reasonCode = 'SECURITY';
      return [
        after('recoveryMarkerId', next.data.recoveryMarkerId),
        after('outcome', next.data.outcome),
        ...('revokedCount' in next.data &&
        typeof next.data.revokedCount === 'number'
          ? [after('revokedCount', next.data.revokedCount)]
          : []),
      ];
    }
    if (
      correlated &&
      row.beforeValue === null &&
      row.action === 'ACCOUNT_ELIGIBILITY_LOST' &&
      row.actorType === WorkflowActorType.SYSTEM &&
      row.actorRef === 'staff-authentication' &&
      row.actorId === null &&
      row.reasonCode === 'PROVIDER_DRIFT'
    ) {
      const next = z
        .strictObject({ outcome: z.literal('BLOCKED'), revokedCount: count })
        .safeParse(row.afterValue);
      if (!next.success) return [];
      details.reasonCode = 'SECURITY';
      return [
        after('outcome', next.data.outcome),
        after('revokedCount', next.data.revokedCount),
      ];
    }
  }
  if (
    !correlated ||
    row.eventCategory !== 'SECURITY' ||
    row.beforeValue !== null
  )
    return;
  if (
    row.entityType === 'file' &&
    (user || worker) &&
    fileActions.safeParse(row.action).success
  ) {
    const snapshot = fileSnapshot.safeParse(row.afterValue);
    if (!snapshot.success) return [];
    if (
      user &&
      row.action === 'FILE_DELETED' &&
      row.reasonCode === 'FILE_MODERATION'
    )
      details.reasonCode = 'POLICY';
    return [
      after('purpose', snapshot.data.purpose),
      after('status', snapshot.data.status),
    ];
  }
  if (
    worker &&
    row.action === 'PROVIDER_OPERATION_OUTCOME' &&
    (row.entityType === 'user' || row.entityType === 'staff_onboarding')
  ) {
    const snapshot = providerSnapshot.safeParse(row.afterValue);
    if (snapshot.success)
      return [
        after('workState', snapshot.data.status),
        after('outcome', snapshot.data.outcome),
      ];
  }
  if (
    row.actorType === WorkflowActorType.BOOTSTRAP &&
    row.actorId === null &&
    row.action === 'BOOTSTRAP_OPENED' &&
    row.entityType === 'staff_onboarding'
  ) {
    const snapshot = z
      .strictObject({
        intendedRole: z.literal(RoleCode.ADMIN),
        warehouseId: z.null(),
        status: z.literal('OPEN'),
      })
      .safeParse(row.afterValue);
    if (snapshot.success)
      return [
        after('role', snapshot.data.intendedRole),
        after('status', snapshot.data.status),
      ];
  }
  if (row.eventCategory === 'SECURITY' && row.beforeValue === null) {
    if (
      user &&
      details.event.requestId &&
      row.entityType === 'staff_onboarding'
    ) {
      const actions = {
        STAFF_INVITATION_ISSUED: { state: 'OPEN', reasonCode: null },
        STAFF_INVITATION_REVOKED: {
          state: 'REVOKED',
          reasonCode: 'INVITATION_REVOCATION',
        },
        STAFF_INVITATION_REISSUED: {
          state: 'OPEN',
          reasonCode: 'INVITATION_REISSUE',
        },
      } as const;
      const action = actions[row.action as keyof typeof actions];
      if (action && (row.reasonCode ?? null) === action.reasonCode) {
        const core = z.strictObject({
          state: z.literal(action.state),
          role: z.enum([
            RoleCode.ADMIN,
            RoleCode.OPERATIONS,
            RoleCode.INVENTORY,
            RoleCode.FIELD_TEAM_LEADER,
          ]),
          warehouseId: uuid.nullable(),
        });
        const result = (
          action.reasonCode
            ? core.extend({ reason: z.enum(staffInvitationReasons) })
            : core
        ).safeParse(row.afterValue);
        if (result.success) {
          if ('reason' in result.data)
            details.reasonCode = z
              .enum(staffInvitationReasons)
              .parse(result.data.reason);
          return [
            after('status', result.data.state),
            after('role', result.data.role),
            after('warehouseId', result.data.warehouseId),
          ];
        }
      }
    }
    if (
      correlated &&
      row.entityType === 'staff_onboarding' &&
      row.actorType === WorkflowActorType.SYSTEM &&
      row.actorId === null
    ) {
      if (row.action === 'STAFF_IDENTITY_PROOF_CONFIRMED') {
        const proof = z
          .strictObject({
            kind: z.enum(['PASSWORD', 'EMAIL', 'PHONE']),
            outcome: z.literal('CONFIRMED'),
          })
          .safeParse(row.afterValue);
        if (proof.success)
          return [
            after('proofKind', proof.data.kind),
            after('outcome', proof.data.outcome),
          ];
      }
    }
    if (
      correlated &&
      row.entityType === 'staff_auth_attempt' &&
      row.actorType === WorkflowActorType.SYSTEM &&
      row.actorId === null
    ) {
      if (
        row.action === 'STAFF_AUTH_DENIED' ||
        row.action === 'STAFF_AUTH_CONTEXT_ESTABLISHED'
      ) {
        const result = z
          .strictObject({
            outcome:
              row.action === 'STAFF_AUTH_DENIED'
                ? z.enum(['DENIED', 'CANCELLED'])
                : z.literal('CONFIRMED'),
          })
          .safeParse(row.afterValue);
        if (result.success) return [after('outcome', result.data.outcome)];
      }
    }
    if (user && details.event.requestId && row.entityType === 'auth_session') {
      if (
        row.action === 'STAFF_SESSION_ADMITTED' &&
        z
          .strictObject({ outcome: z.literal('ADMITTED') })
          .safeParse(row.afterValue).success
      )
        return [after('outcome', 'ADMITTED')];
      if (
        row.action === 'STAFF_SESSION_REVOKED' &&
        z
          .strictObject({ revocationCount: z.literal(1) })
          .safeParse(row.afterValue).success
      )
        return [after('revokedCount', '1')];
    }
    if (
      correlated &&
      ((row.action === 'STAFF_ACTIVATED' &&
        row.entityType === 'user' &&
        user &&
        row.actorId === row.entityId) ||
        (row.action === 'BOOTSTRAP_ACTIVATED' &&
          row.entityType === 'staff_onboarding' &&
          row.actorType === WorkflowActorType.BOOTSTRAP &&
          row.actorId === null)) &&
      z
        .strictObject({
          role: z.literal(RoleCode.ADMIN),
          warehouseId: z.null(),
          outcome: z.literal('ACTIVATED'),
        })
        .safeParse(row.afterValue).success
    )
      return [
        after('role', RoleCode.ADMIN),
        after('warehouseId', null),
        after('outcome', 'ACTIVATED'),
      ];
  }
}

// These eight action shapes existed before M01 and are unchanged in version 1.
const historicalActions = z.discriminatedUnion('action', [
  z.object({
    ...user,
    action: z.literal('USER_CREATED'),
    beforeValue: z.null(),
    afterValue: z.strictObject({
      role: z.enum(RoleCode),
      status: z.enum(UserStatus),
    }),
  }),
  z.object({
    ...user,
    action: z.literal('USER_PROFILE_UPDATED'),
    beforeValue: z.null(),
    afterValue: z.strictObject({
      changedFields: z
        .array(z.enum(['firstName', 'lastName']))
        .min(1)
        .max(2)
        .refine((fields) => new Set(fields).size === fields.length),
    }),
  }),
  z.object({
    ...user,
    action: z.literal('USER_EMAIL_UPDATED'),
    beforeValue: z.null(),
    afterValue: z.strictObject({
      changedFields: z.tuple([z.literal('email')]),
      recoveryProtectionHours: z.literal(24),
    }),
  }),
  z.object({
    ...user,
    action: z.literal('USER_PHONE_UPDATED'),
    beforeValue: z.null(),
    afterValue: z.strictObject({
      changedFields: z.tuple([z.literal('phone')]),
      workflow: z.literal('phone_change'),
    }),
  }),
  z.object({
    action: z.literal('GOVERNORATE_STATUS_CHANGED'),
    entityType: z.literal('governorate'),
    entityId: int32IdText,
    beforeValue: active,
    afterValue: active,
  }),
  z.object({
    ...zone,
    action: z.literal('DELIVERY_ZONE_CREATED'),
    beforeValue: z.null(),
    afterValue: serviceable.extend({ name: z.string() }),
  }),
  z.object({
    ...zone,
    action: z.literal('DELIVERY_ZONE_STATUS_CHANGED'),
    beforeValue: serviceable,
    afterValue: serviceable,
  }),
  z.object({
    action: z.literal('AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED'),
    entityType: z.literal('area'),
    entityId: bigintIdText,
    beforeValue: assignment,
    afterValue: assignment,
  }),
]);

const zoneName = z.strictObject({
  name: z.string().refine(isSafeAuditDeliveryZoneName),
});
const zoneRename = z.object({
  ...zone,
  action: z.literal('DELIVERY_ZONE_RENAMED'),
  eventCategory: z.literal('BUSINESS'),
  beforeValue: zoneName,
  afterValue: zoneName,
});

const disclosureActions = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CUSTOMER_CONTACT_SEARCHED'),
    entityType: z.literal('customer_contact_search'),
    entityId: z.null(),
    purposeCode: z.literal('CUSTOMER_CONTACT_SEARCH'),
    afterValue: z.strictObject({
      kind: z.enum(['EMAIL', 'PHONE']),
      matched: z.boolean(),
      purpose: customerPurpose,
    }),
  }),
  z.object({
    ...user,
    action: z.literal('CUSTOMER_CONTACT_REVEALED'),
    purposeCode: z.literal('CUSTOMER_CONTACT_REVEAL'),
    afterValue: z.strictObject({ purpose: customerPurpose }),
  }),
  z.object({
    ...user,
    action: z.literal('CUSTOMER_ADDRESSES_DISCLOSED'),
    purposeCode: z.literal('CUSTOMER_ADDRESS_READ'),
    afterValue: z.strictObject({
      purpose: customerPurpose,
      returnedCount: z.int().min(0).max(100),
    }),
  }),
  z.object({
    action: z.literal('AUDIT_DETAILS_DISCLOSED'),
    entityType: z.literal(auditEventTarget),
    entityId: uuid,
    purposeCode: z.literal('AUDIT_DETAIL_READ'),
    afterValue: z.strictObject({ purpose: z.enum(auditDisclosurePurposes) }),
  }),
]);

const historicalCategories = {
  USER_CREATED: 'SECURITY',
  USER_PROFILE_UPDATED: 'BUSINESS',
  USER_EMAIL_UPDATED: 'SECURITY',
  USER_PHONE_UPDATED: 'SECURITY',
  GOVERNORATE_STATUS_CHANGED: 'BUSINESS',
  DELIVERY_ZONE_CREATED: 'BUSINESS',
  DELIVERY_ZONE_STATUS_CHANGED: 'BUSINESS',
  AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED: 'BUSINESS',
} as const satisfies Record<
  z.infer<typeof historicalActions>['action'],
  'BUSINESS' | 'SECURITY'
>;

const legacyCatalogChange = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CATALOG_SERVICE_COMPONENT_UPDATED'),
    entityType: z.literal('service_component'),
    entityId: int32IdText,
    afterValue: z.object({
      nameAr: z.string().optional(),
      nameEn: z.string().optional(),
      description: z.string().nullable().optional(),
    }),
  }),
  ...(
    [
      ['CATALOG_SERVICE_IMAGE_CHANGED', 'service'],
      ['CATALOG_PACKAGE_IMAGE_CHANGED', 'package'],
    ] as const
  ).map(([action, entityType]) =>
    z.object({
      action: z.literal(action),
      entityType: z.literal(entityType),
      entityId: int32IdText,
      beforeValue: z.object({ imageFileId: uuid.nullable() }),
      afterValue: z.object({ imageFileId: uuid.nullable() }),
    }),
  ),
]);

const commerceAudit = z.discriminatedUnion('action', [
  draftAudit,
  orderQuoteIssuedAudit,
  orderAssessmentRequestedAudit,
  orderAssessmentQuoteIssuedAudit,
  orderConfirmedAudit,
  orderDemoExecutionAudit,
  priceRateCreatedAudit,
  priceRateReplacedAudit,
  quoteIssuedAudit,
  assessmentQuoteIssuedAudit,
  quoteRejectedAudit,
  quoteAcceptedAudit,
  orderRecoveredForReschedulingAudit,
  quoteWithdrawnForReschedulingAudit,
]);

function commerceChanges(row: DetailRow): AuditChange[] | undefined {
  if (row.eventCategory !== 'BUSINESS') return;
  const event = commerceAudit.safeParse({
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    ...(row.beforeValue === null ? {} : { beforeValue: row.beforeValue }),
    afterValue: row.afterValue,
  });
  if (!event.success) return;
  const data = event.data;
  if (data.entityType === 'order')
    return [
      change(
        'status',
        data.beforeValue?.status ?? null,
        data.afterValue?.status ?? null,
      ),
    ];
  if (
    data.action === 'QUOTE_REJECTED' ||
    data.action === 'QUOTE_ACCEPTED' ||
    data.action === 'QUOTE_WITHDRAWN_FOR_RESCHEDULING'
  )
    return [change('status', 'ACTIVE', data.afterValue.status)];
  if (
    data.action === 'QUOTE_ISSUED' ||
    data.action === 'QUOTE_ISSUED_FROM_ASSESSMENT'
  )
    return [change('status', data.beforeValue?.status ?? null, 'ACTIVE')];
  if (data.action === 'PRICE_RATE_REPLACED')
    return [after('changedFields', 'effectiveFrom,effectiveTo')];
  return [
    after(
      'changedFields',
      'amount,currencyCode,effectiveFrom,pricingUnit,rateType',
    ),
  ];
}

export function toAuditDetails(row: DetailRow): AuditDetails {
  // Only registered detail projections may attach an operator reference or reason.
  const details: AuditDetails = {
    event: toAuditMetadata(row),
    actorRef: null,
    reasonCode: null,
    purposeCode: null,
    changes: [],
  };
  const changes = batchDetails(row, details);
  if (changes) return { ...details, changes };
  if (
    row.actorType === WorkflowActorType.SYSTEM &&
    row.actorId === null &&
    uuid.safeParse(row.operationId).success &&
    row.purposeCode === null &&
    row.actorRef === 'development-order-execution' &&
    row.action === 'ORDER_DEMO_EXECUTION_ADVANCED' &&
    row.eventVersion === 1
  ) {
    const demoChanges = commerceChanges(row);
    if (demoChanges)
      return { ...details, actorRef: row.actorRef, changes: demoChanges };
  }
  if (
    row.actorType !== WorkflowActorType.USER ||
    !uuid.safeParse(row.actorId).success
  )
    return details;
  if (row.eventVersion === null) {
    if (row.eventCategory === null && row.purposeCode === null) {
      const legacy = legacyCatalogChange.safeParse(row);
      if (legacy.success) {
        const event = legacy.data;
        if (event.action === 'CATALOG_SERVICE_COMPONENT_UPDATED') {
          const fields = Object.keys(event.afterValue).sort();
          if (fields.length)
            details.changes = [after('changedFields', fields.join(','))];
        } else {
          details.changes = [
            change(
              'imageFileId',
              event.beforeValue.imageFileId,
              event.afterValue.imageFileId,
            ),
          ];
        }
        return details;
      }
      details.changes = historicalChanges(row);
    }
    return details;
  }

  if (
    row.eventVersion !== 1 ||
    details.event.requestId === null ||
    (row.operationId !== null && !uuid.safeParse(row.operationId).success)
  )
    return details;

  if (row.purposeCode === null) {
    const commerce = commerceChanges(row);
    if (commerce) {
      details.changes = commerce;
    } else if (row.action === 'DELIVERY_ZONE_RENAMED') {
      const rename = zoneRename.safeParse(row);
      if (rename.success) {
        const { beforeValue, afterValue } = rename.data;
        details.changes = [change('name', beforeValue.name, afterValue.name)];
      }
    } else if (row.eventCategory === 'BUSINESS' && row.beforeValue === null) {
      const catalog = catalogAuditPayload.safeParse({
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        afterValue: row.afterValue,
      });
      details.changes = catalog.success
        ? catalogChanges(catalog.data.afterValue)
        : historicalChanges(row);
    } else {
      details.changes = historicalChanges(row);
    }
  } else if (row.eventCategory === 'SECURITY' && row.beforeValue === null) {
    const disclosure = disclosureActions.safeParse(row);
    if (!disclosure.success) return details;
    const { afterValue } = disclosure.data;
    details.purposeCode = afterValue.purpose;
    details.changes = [after('purpose', afterValue.purpose)];
    if ('kind' in afterValue) {
      details.changes.push(
        after('searchKind', afterValue.kind),
        after('matched', afterValue.matched),
      );
    }
    if ('returnedCount' in afterValue)
      details.changes.push(after('resultCount', afterValue.returnedCount));
  }
  return details;
}

function catalogChanges(
  snapshot: z.infer<typeof catalogAuditPayload>['afterValue'],
) {
  const changes = [
    after('changedFields', [...snapshot.changedFields].sort().join(',')),
  ];
  if ('isActive' in snapshot && snapshot.isActive !== undefined)
    changes.push(after('isActive', snapshot.isActive));
  if ('imageFileId' in snapshot && snapshot.imageFileId !== undefined)
    changes.push(after('imageFileId', snapshot.imageFileId));
  return changes;
}

function historicalChanges(row: DetailRow): AuditChange[] {
  const parsed = historicalActions.safeParse(row);
  if (!parsed.success) return [];
  const event = parsed.data;
  if (
    row.eventVersion === 1 &&
    row.eventCategory !== historicalCategories[event.action]
  )
    return [];
  if (event.entityType === 'user' && event.entityId !== row.actorId) return [];

  switch (event.action) {
    case 'USER_CREATED':
      return [
        after('role', event.afterValue.role),
        after('status', event.afterValue.status),
      ];
    case 'USER_PROFILE_UPDATED':
    case 'USER_EMAIL_UPDATED':
    case 'USER_PHONE_UPDATED':
      return [
        after(
          'changedFields',
          [...event.afterValue.changedFields].sort().join(','),
        ),
      ];
    case 'GOVERNORATE_STATUS_CHANGED':
      return [
        change(
          'isActive',
          event.beforeValue.isActive,
          event.afterValue.isActive,
        ),
      ];
    case 'DELIVERY_ZONE_CREATED': {
      const { name, isServiceable } = event.afterValue;
      // The snapshot shape is already verified. Withhold only an invalid name.
      const serviceability = after('isServiceable', isServiceable);
      return isSafeAuditDeliveryZoneName(name)
        ? [after('name', name), serviceability]
        : [serviceability];
    }
    case 'DELIVERY_ZONE_STATUS_CHANGED':
      return [
        change(
          'isServiceable',
          event.beforeValue.isServiceable,
          event.afterValue.isServiceable,
        ),
      ];
    case 'AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED':
      return [
        change(
          'deliveryZoneId',
          event.beforeValue.deliveryZoneId,
          event.afterValue.deliveryZoneId,
        ),
      ];
  }
}

type Scalar = string | boolean | number | null;

function normalize(value: Scalar): string | null {
  return value === null ? null : String(value);
}

function after(field: AuditChange['field'], value: Scalar): AuditChange {
  return { field, after: normalize(value) };
}

function change(
  field: AuditChange['field'],
  before: Scalar,
  after: Scalar,
): AuditChange {
  return { field, before: normalize(before), after: normalize(after) };
}
