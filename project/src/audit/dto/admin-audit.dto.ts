import { HttpStatus, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';

import { BusinessException } from '../../common/exceptions/business.exception.js';
import {
  auditDisclosurePurposes,
  customerDisclosurePurposes,
  type AuditCategory,
} from '../audit-event.js';
import type { WorkflowActorType } from '../audit-log.entity.js';

const pageNumber = (max: number) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
    z.int().min(1).max(max),
  );

const identifier = (max: number) =>
  z
    .string()
    .refine(
      (value) =>
        value.length <= max * 2 &&
        value.trim().length > 0 &&
        Array.from(value).length <= max &&
        !/[\p{Cc}\p{Cs}]/u.test(value),
    );

// Require a timezone and seconds. PostgreSQL stores up to six fractional digits.
const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      /T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
        value,
      ) && Number.isFinite(Date.parse(value)),
  );

export const auditEventIdSchema = z.uuid();
export const auditQuerySchema = z.strictObject({
  page: pageNumber(1000).default(1),
  limit: pageNumber(100).default(20),
  category: z.enum(['BUSINESS', 'SECURITY']).optional(),
  action: identifier(100).optional(),
  entityType: identifier(100).optional(),
  entityId: identifier(200).optional(),
  actorId: auditEventIdSchema.optional(),
  from: timestamp.optional(),
  to: timestamp.optional(),
});

export const auditPurposeInputSchema = z.strictObject({
  purpose: z.enum(auditDisclosurePurposes),
});
export const auditDetailsQuerySchema = z.strictObject({});

export type AuditQuery = z.output<typeof auditQuerySchema>;
export type AuditPurposeInput = z.output<typeof auditPurposeInputSchema>;
export type AuditPurpose = AuditPurposeInput['purpose'];
export type CustomerPurpose = (typeof customerDisclosurePurposes)[number];
export type Reason =
  'SECURITY' | 'POLICY' | 'EMPLOYMENT' | 'DATA_CORRECTION' | 'OPERATIONS';

export type AuditActor =
  `${WorkflowActorType}` | 'RECOVERY_APPROVER' | 'RECOVERY_EXECUTOR';

export interface AuditMetadata {
  id: string;
  action: string;
  category: AuditCategory | null;
  eventVersion: number | null;
  actorType: AuditActor;
  actorId: string | null;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  operationId: string | null;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export type AuditField =
  | 'status'
  | 'role'
  | 'warehouseId'
  | 'isStaffAssignmentEligible'
  | 'name'
  | 'isActive'
  | 'isServiceable'
  | 'deliveryZoneId'
  | 'imageFileId'
  | 'changedFields'
  | 'proofKind'
  | 'searchKind'
  | 'matched'
  | 'resultCount'
  | 'workState'
  | 'outcome'
  | 'purpose'
  | 'recoveryMarkerId'
  | 'revokedCount';

export interface AuditChange {
  field: AuditField;
  before?: string | null;
  after?: string | null;
}

export interface AuditDetails {
  event: AuditMetadata;
  actorRef: string | null;
  reasonCode: Reason | null;
  purposeCode: CustomerPurpose | AuditPurpose | null;
  changes: AuditChange[];
}

export function invalidAuditInput(): BusinessException {
  return new BusinessException(
    'VALIDATION_ERROR',
    'Validation failed',
    HttpStatus.BAD_REQUEST,
  );
}

export function auditInput<T>(schema: z.ZodType<T>): PipeTransform<unknown, T> {
  return {
    transform(value) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw invalidAuditInput();
      return parsed.data;
    },
  };
}
