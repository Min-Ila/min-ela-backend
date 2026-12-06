import { z } from 'zod';

import { RoleCode } from '../roles/role-code.enum.js';
import { UserStatus } from '../users/user-status.enum.js';
import { WorkflowActorType } from './audit-log.entity.js';
import { CatalogImagePurpose } from '../modules/files/constants/catalog-image-policy.js';
import {
  draftAudit,
  orderQuoteIssuedAudit,
  orderAssessmentRequestedAudit,
  orderAssessmentQuoteIssuedAudit,
  orderConfirmedAudit,
  orderDemoExecutionAudit,
  orderRecoveredForReschedulingAudit,
  priceRateCreatedAudit,
  priceRateReplacedAudit,
  quoteIssuedAudit,
  assessmentQuoteIssuedAudit,
  quoteRejectedAudit,
  quoteAcceptedAudit,
  quoteWithdrawnForReschedulingAudit,
} from './commerce-audit.js';
import {
  auditDisclosurePurposes,
  auditEventTarget,
  auditOperationSchema,
  auditRequestSchema,
  auditUserPrincipalSchema,
  catalogComponentAudit,
  catalogPackageAudit,
  catalogServiceAudit,
  customerDisclosurePurposes,
  projectAuditAttribution,
  isSafeAuditDeliveryZoneName,
  staffInvitationReasons,
  warehouseEligibilityReasons,
} from './audit-event.js';

const userEvent = {
  principal: auditUserPrincipalSchema,
  request: auditRequestSchema,
  operation: auditOperationSchema.optional(),
  eventVersion: z.literal(1),
};
const businessEvent = { ...userEvent, eventCategory: z.literal('BUSINESS') };
const securityEvent = { ...userEvent, eventCategory: z.literal('SECURITY') };
const userTarget = { entityType: z.literal('user'), entityId: z.uuid() };

const int32Id = z.int().min(1).max(2_147_483_647);
const int32IdText = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((id) => Number(id) <= 2_147_483_647);
const bigintIdText = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((id) => id.length < 19 || id <= '9223372036854775807');

const zoneTarget = {
  entityType: z.literal('delivery_zone'),
  entityId: int32IdText,
};
const governorateStatus = z.strictObject({ isActive: z.boolean() });
const zoneStatus = z.strictObject({ isServiceable: z.boolean() });
const zoneName = z.strictObject({
  name: z.string().refine(isSafeAuditDeliveryZoneName),
});
const areaAssignment = z.strictObject({ deliveryZoneId: int32Id.nullable() });

const disclosurePurpose = z.enum(customerDisclosurePurposes);

const worker = z.strictObject({
  type: z.literal(WorkflowActorType.WORKER),
  actorRef: z.enum(['file-reconciler', 'identity-provider-worker']),
});
const operationalEvent = {
  operation: auditOperationSchema,
  request: auditRequestSchema.optional(),
  eventVersion: z.literal(1),
  eventCategory: z.literal('SECURITY'),
};
const fileEvent = {
  ...operationalEvent,
  principal: z.union([
    auditUserPrincipalSchema,
    worker.extend({ actorRef: z.literal('file-reconciler') }),
  ]),
  entityType: z.literal('file'),
  entityId: z.uuid(),
  afterValue: z.strictObject({
    purpose: z.enum(CatalogImagePurpose),
    status: z.enum(['PENDING', 'READY', 'REJECTED', 'DELETED']),
  }),
};
const warehouseTarget = {
  ...businessEvent,
  entityType: z.literal('warehouse'),
  entityId: z.uuid(),
};
const eligibility = z.strictObject({ isStaffAssignmentEligible: z.boolean() });
const staffOnboardingTarget = {
  entityType: z.literal('staff_onboarding'),
  entityId: z.uuid(),
};
const r1StaffAssignment = {
  role: z.literal(RoleCode.ADMIN),
  warehouseId: z.null(),
};
const staffRole = z.enum([
  RoleCode.ADMIN,
  RoleCode.OPERATIONS,
  RoleCode.INVENTORY,
  RoleCode.FIELD_TEAM_LEADER,
]);
const staffAssignment = { role: staffRole, warehouseId: z.uuid().nullable() };
const reason = z.enum(staffInvitationReasons);
const statusSnapshot = z.strictObject({ status: z.enum(UserStatus) });
const revokedCount = z.int().min(0);
const workState = z.enum([
  'NONE',
  'QUEUED',
  'RUNNING',
  'CONFIRMED',
  'RETRY_SCHEDULED',
  'FAILED',
  'REVIEW_REQUIRED',
]);
const adminAccountActions = [
  'STAFF_ROLE_CHANGED',
  'STAFF_WAREHOUSE_CHANGED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_DEACTIVATED',
  'STAFF_REACTIVATION_REQUESTED',
  'STAFF_REACTIVATED',
  'ADMIN_RECOVERY_APPROVED',
  'ADMIN_RECOVERY_EXECUTED',
  'ACCOUNT_ELIGIBILITY_LOST',
] as const;
const staffCeremonyEvent = {
  ...securityEvent,
  principal: z.strictObject({
    type: z.literal(WorkflowActorType.SYSTEM),
    actorRef: z.literal('staff-authentication'),
  }),
};
const staffSessionTarget = {
  entityType: z.literal('auth_session'),
  entityId: z.uuid(),
};

const assessmentSystemEvent = {
  ...operationalEvent,
  eventCategory: z.literal('BUSINESS'),
  principal: z.strictObject({
    type: z.literal(WorkflowActorType.SYSTEM),
    actorRef: z.literal('development-assessment'),
  }),
};

const auditEventSchema = z
  .discriminatedUnion('action', [
    draftAudit.extend(businessEvent),
    orderQuoteIssuedAudit.extend(businessEvent),
    orderAssessmentRequestedAudit.extend(businessEvent),
    orderAssessmentQuoteIssuedAudit.extend(assessmentSystemEvent),
    orderConfirmedAudit.extend(businessEvent),
    orderDemoExecutionAudit.extend({
      ...assessmentSystemEvent,
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.SYSTEM),
        actorRef: z.literal('development-order-execution'),
      }),
    }),
    priceRateCreatedAudit.extend(businessEvent),
    priceRateReplacedAudit.extend(businessEvent),
    quoteIssuedAudit.extend(businessEvent),
    assessmentQuoteIssuedAudit.extend(assessmentSystemEvent),
    quoteRejectedAudit.extend(businessEvent),
    quoteAcceptedAudit.extend(businessEvent),
    orderRecoveredForReschedulingAudit.extend(businessEvent),
    quoteWithdrawnForReschedulingAudit.extend(businessEvent),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('USER_CREATED'),
      afterValue: z.strictObject({
        role: z.enum(RoleCode),
        status: z.enum(UserStatus),
      }),
    }),
    z.strictObject({
      ...businessEvent,
      ...userTarget,
      action: z.literal('USER_PROFILE_UPDATED'),
      afterValue: z.strictObject({
        changedFields: z
          .array(z.enum(['firstName', 'lastName']))
          .min(1)
          .max(2)
          .refine((fields) => new Set(fields).size === fields.length),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('USER_EMAIL_UPDATED'),
      afterValue: z.strictObject({
        changedFields: z.tuple([z.literal('email')]),
        recoveryProtectionHours: z.literal(24),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('USER_PHONE_UPDATED'),
      afterValue: z.strictObject({
        changedFields: z.tuple([z.literal('phone')]),
        workflow: z.literal('phone_change'),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      action: z.literal('CUSTOMER_CONTACT_SEARCHED'),
      entityType: z.literal('customer_contact_search'),
      entityId: z.null(),
      purposeCode: z.literal('CUSTOMER_CONTACT_SEARCH'),
      afterValue: z.strictObject({
        kind: z.enum(['EMAIL', 'PHONE']),
        matched: z.boolean(),
        purpose: disclosurePurpose,
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('CUSTOMER_CONTACT_REVEALED'),
      purposeCode: z.literal('CUSTOMER_CONTACT_REVEAL'),
      afterValue: z.strictObject({ purpose: disclosurePurpose }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('CUSTOMER_ADDRESSES_DISCLOSED'),
      purposeCode: z.literal('CUSTOMER_ADDRESS_READ'),
      afterValue: z.strictObject({
        purpose: disclosurePurpose,
        returnedCount: z.int().min(0).max(100),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      action: z.literal('AUDIT_DETAILS_DISCLOSED'),
      entityType: z.literal(auditEventTarget),
      entityId: z.uuid(),
      purposeCode: z.literal('AUDIT_DETAIL_READ'),
      afterValue: z.strictObject({ purpose: z.enum(auditDisclosurePurposes) }),
    }),
    z.strictObject({
      ...businessEvent,
      action: z.literal('GOVERNORATE_STATUS_CHANGED'),
      entityType: z.literal('governorate'),
      entityId: int32IdText,
      beforeValue: governorateStatus,
      afterValue: governorateStatus,
    }),
    z.strictObject({
      ...businessEvent,
      ...zoneTarget,
      action: z.literal('DELIVERY_ZONE_CREATED'),
      afterValue: zoneStatus.extend({
        name: z
          .string()
          .refine(
            (name) => name.trim().length > 0 && Array.from(name).length <= 100,
          ),
      }),
    }),
    z.strictObject({
      ...businessEvent,
      ...zoneTarget,
      action: z.literal('DELIVERY_ZONE_STATUS_CHANGED'),
      beforeValue: zoneStatus,
      afterValue: zoneStatus,
    }),
    z.strictObject({
      ...businessEvent,
      ...zoneTarget,
      action: z.literal('DELIVERY_ZONE_RENAMED'),
      beforeValue: zoneName,
      afterValue: zoneName,
    }),
    z.strictObject({
      ...businessEvent,
      action: z.literal('AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED'),
      entityType: z.literal('area'),
      entityId: bigintIdText,
      beforeValue: areaAssignment,
      afterValue: areaAssignment,
    }),
    catalogServiceAudit.extend(businessEvent),
    catalogComponentAudit.extend(businessEvent),
    catalogPackageAudit.extend(businessEvent),
    z.strictObject({ ...fileEvent, action: z.literal('FILE_UPLOAD_RESERVED') }),
    z.strictObject({
      ...fileEvent,
      action: z.literal('FILE_UPLOAD_CONFIRMED'),
    }),
    z.strictObject({ ...fileEvent, action: z.literal('FILE_SCAN_RESOLVED') }),
    z.strictObject({
      ...fileEvent,
      action: z.literal('FILE_RECONCILIATION_REVIEW'),
    }),
    z.strictObject({
      ...fileEvent,
      principal: auditUserPrincipalSchema,
      action: z.literal('FILE_DELETED'),
      reasonCode: z.literal('FILE_MODERATION'),
    }),
    z.strictObject({
      ...warehouseTarget,
      action: z.literal('WAREHOUSE_CREATED'),
      afterValue: eligibility.extend({ isActive: z.literal(false) }),
    }),
    z.strictObject({
      ...warehouseTarget,
      action: z.literal('WAREHOUSE_DESCRIPTION_UPDATED'),
      afterValue: z.strictObject({
        changedFields: z
          .array(z.enum(['name', 'addressLine']))
          .min(1)
          .max(2)
          .refine((fields) => fields.length === new Set(fields).size),
      }),
    }),
    z.strictObject({
      ...warehouseTarget,
      action: z.literal('WAREHOUSE_ELIGIBILITY_CHANGED'),
      reasonCode: z.literal('ELIGIBILITY_CHANGE'),
      beforeValue: eligibility,
      afterValue: eligibility.extend({
        reason: z.enum(warehouseEligibilityReasons),
      }),
    }),
    z.strictObject({
      ...operationalEvent,
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.BOOTSTRAP),
        actorRef: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
      }),
      action: z.literal('BOOTSTRAP_OPENED'),
      entityType: z.literal('staff_onboarding'),
      entityId: z.uuid(),
      afterValue: z.strictObject({
        intendedRole: z.literal(RoleCode.ADMIN),
        warehouseId: z.null(),
        status: z.literal('OPEN'),
      }),
    }),
    z.strictObject({
      ...operationalEvent,
      principal: worker.extend({
        actorRef: z.literal('identity-provider-worker'),
      }),
      action: z.literal('PROVIDER_OPERATION_OUTCOME'),
      entityType: z.enum(['user', 'staff_onboarding']),
      entityId: z.uuid(),
      afterValue: z.strictObject({
        status: z.enum(['SUCCEEDED', 'SUPERSEDED', 'REVIEW']),
        outcome: z.enum([
          'CONFIRMED',
          'STALE_INTENT',
          'AMBIGUOUS',
          'ATTEMPTS_EXHAUSTED',
          'LEASE_EXPIRED',
          'UNSAFE_PREDECESSOR',
        ]),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_INVITATION_ISSUED'),
      afterValue: z.strictObject({
        ...staffAssignment,
        state: z.literal('OPEN'),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_INVITATION_REVOKED'),
      reasonCode: z.literal('INVITATION_REVOCATION'),
      afterValue: z.strictObject({
        ...staffAssignment,
        state: z.literal('REVOKED'),
        reason: z.enum(staffInvitationReasons),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_INVITATION_REISSUED'),
      reasonCode: z.literal('INVITATION_REISSUE'),
      afterValue: z.strictObject({
        ...staffAssignment,
        state: z.literal('OPEN'),
        reason: z.enum(staffInvitationReasons),
      }),
    }),
    z.strictObject({
      ...staffCeremonyEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_INVITATION_ACCEPTED'),
      afterValue: z.strictObject({ outcome: z.literal('ACCEPTED') }),
    }),
    z.strictObject({
      ...staffCeremonyEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_IDENTITY_PROOF_CONFIRMED'),
      afterValue: z.strictObject({
        kind: z.enum(['PASSWORD', 'EMAIL', 'PHONE']),
        outcome: z.literal('CONFIRMED'),
      }),
    }),
    z.strictObject({
      ...staffCeremonyEvent,
      ...staffOnboardingTarget,
      action: z.literal('STAFF_TOTP_ENROLLMENT_CONFIRMED'),
      afterValue: z.strictObject({ outcome: z.literal('CONFIRMED') }),
    }),
    z.strictObject({
      ...staffCeremonyEvent,
      entityType: z.literal('staff_auth_attempt'),
      entityId: z.uuid(),
      action: z.literal('STAFF_AUTH_CONTEXT_ESTABLISHED'),
      afterValue: z.strictObject({ outcome: z.literal('CONFIRMED') }),
    }),
    z.strictObject({
      ...staffCeremonyEvent,
      entityType: z.literal('staff_auth_attempt'),
      entityId: z.uuid(),
      action: z.literal('STAFF_AUTH_DENIED'),
      afterValue: z.strictObject({ outcome: z.enum(['DENIED', 'CANCELLED']) }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('STAFF_TOTP_REPLAY_DENIED'),
      afterValue: z.strictObject({ outcome: z.literal('DENIED') }),
    }),
    z.strictObject({
      ...operationalEvent,
      ...userTarget,
      action: z.literal('ADMIN_RECOVERY_APPROVED'),
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.SYSTEM),
        actorRef: z
          .string()
          .regex(/^recovery-approver:[A-Za-z0-9][A-Za-z0-9._:/-]{0,150}$/),
      }),
      reasonCode: z.literal('EMERGENCY_RECOVERY'),
      afterValue: z.strictObject({
        recoveryMarkerId: z.uuid(),
        outcome: z.literal('APPROVED'),
      }),
    }),
    z.strictObject({
      ...operationalEvent,
      ...userTarget,
      action: z.literal('ADMIN_RECOVERY_EXECUTED'),
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.SYSTEM),
        actorRef: z
          .string()
          .regex(/^recovery-executor:[A-Za-z0-9][A-Za-z0-9._:/-]{0,150}$/),
      }),
      reasonCode: z.literal('EMERGENCY_RECOVERY'),
      afterValue: z.strictObject({
        recoveryMarkerId: z.uuid(),
        outcome: z.literal('HOLD'),
        revokedCount,
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('ADMIN_RECOVERY_REENROLLED'),
      operation: auditOperationSchema,
      afterValue: z.strictObject({
        recoveryMarkerId: z.uuid(),
        outcome: z.literal('CONFIRMED'),
      }),
    }),
    z.strictObject({
      ...operationalEvent,
      ...userTarget,
      action: z.literal('ACCOUNT_ELIGIBILITY_LOST'),
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.SYSTEM),
        actorRef: z.literal('staff-authentication'),
      }),
      reasonCode: z.literal('PROVIDER_DRIFT'),
      afterValue: z.strictObject({
        outcome: z.literal('BLOCKED'),
        revokedCount,
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('STAFF_ROLE_CHANGED'),
      reasonCode: z.literal('ROLE_CHANGE'),
      beforeValue: z.strictObject({ role: staffRole }),
      afterValue: z.strictObject({ role: staffRole, reason, revokedCount }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('STAFF_WAREHOUSE_CHANGED'),
      reasonCode: z.literal('ASSIGNMENT_CHANGE'),
      beforeValue: z.strictObject({ warehouseId: z.uuid().nullable() }),
      afterValue: z.strictObject({
        warehouseId: z.uuid().nullable(),
        reason,
        revokedCount,
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.enum([
        'ACCOUNT_SUSPENDED',
        'ACCOUNT_DEACTIVATED',
        'STAFF_REACTIVATION_REQUESTED',
      ]),
      reasonCode: z.enum([
        'SECURITY_RISK',
        'POLICY_VIOLATION',
        'EMPLOYMENT_ENDED',
        'ACCOUNT_STATUS_CHANGE',
        'STAFF_REACTIVATION',
      ]),
      beforeValue: statusSnapshot,
      afterValue: statusSnapshot.extend({ reason, revokedCount, workState }),
    }),
    z.strictObject({
      ...operationalEvent,
      ...userTarget,
      action: z.literal('STAFF_REACTIVATED'),
      principal: worker.extend({
        actorRef: z.literal('identity-provider-worker'),
      }),
      beforeValue: z.strictObject({ status: z.literal(UserStatus.SUSPENDED) }),
      afterValue: z.strictObject({
        status: z.literal(UserStatus.ACTIVE),
        revokedCount,
        workState: z.literal('CONFIRMED'),
      }),
    }),
    z.strictObject({
      ...securityEvent,
      ...staffSessionTarget,
      action: z.literal('STAFF_SESSION_ADMITTED'),
      afterValue: z.strictObject({ outcome: z.literal('ADMITTED') }),
    }),
    z.strictObject({
      ...securityEvent,
      ...staffSessionTarget,
      action: z.literal('STAFF_SESSION_REVOKED'),
      afterValue: z.strictObject({ revocationCount: z.literal(1) }),
    }),
    z.strictObject({
      ...securityEvent,
      ...userTarget,
      action: z.literal('STAFF_ACTIVATED'),
      afterValue: z.strictObject({
        ...staffAssignment,
        outcome: z.literal('ACTIVATED'),
      }),
    }),
    z.strictObject({
      ...operationalEvent,
      ...staffOnboardingTarget,
      principal: z.strictObject({
        type: z.literal(WorkflowActorType.BOOTSTRAP),
        actorRef: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
      }),
      action: z.literal('BOOTSTRAP_ACTIVATED'),
      afterValue: z.strictObject({
        ...r1StaffAssignment,
        outcome: z.literal('ACTIVATED'),
      }),
    }),
  ])
  .refine(
    (event) =>
      event.entityType !== 'user' ||
      event.action === 'CUSTOMER_CONTACT_REVEALED' ||
      event.action === 'CUSTOMER_ADDRESSES_DISCLOSED' ||
      event.action === 'PROVIDER_OPERATION_OUTCOME' ||
      adminAccountActions.some((action) => action === event.action) ||
      (event.principal.type === WorkflowActorType.USER &&
        event.principal.actorId === event.entityId),
  );

// Persisted history is represented by the entity, with nullable metadata and
// unknown snapshots. The write union accepts only registered version 1 events.
export type AuditEvent = z.input<typeof auditEventSchema>;

export function projectAuditEvent(event: unknown) {
  const result = auditEventSchema.safeParse(event);
  if (!result.success) throw new Error('Invalid typed audit event');

  const { principal, request, operation, ...details } = result.data;
  return {
    ...projectAuditAttribution({ principal, request, operation }),
    ...details,
    beforeValue:
      'beforeValue' in details ? (details.beforeValue ?? null) : null,
    reasonCode: 'reasonCode' in details ? details.reasonCode : null,
    purposeCode: 'purposeCode' in details ? details.purposeCode : null,
  };
}
