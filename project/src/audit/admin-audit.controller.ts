import {
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../config/zod-swagger.js';
import { z } from 'zod';
import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { AdminAuditQueryService } from './admin-audit-query.service.js';
import { AuditCorrelation } from './audit-event.js';
import {
  auditEventIdSchema,
  auditInput,
  auditPurposeInputSchema,
  auditQuerySchema,
  auditDetailsQuerySchema,
  type AuditDetails,
  type AuditMetadata,
  type AuditPurposeInput,
  type AuditQuery,
  type Page,
} from './dto/admin-audit.dto.js';

const metadataView = z.strictObject({
  id: z.uuid(),
  action: z.string(),
  category: z.enum(['BUSINESS', 'SECURITY']).nullable(),
  eventVersion: z.int().nullable(),
  actorType: z.enum([
    'USER',
    'SYSTEM',
    'WORKER',
    'BOOTSTRAP',
    'RECOVERY_APPROVER',
    'RECOVERY_EXECUTOR',
  ]),
  actorId: z.uuid().nullable(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  requestId: z.uuid().nullable(),
  operationId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
const metadataPage = z.strictObject({
  items: z.array(metadataView).max(100),
  total: z.int().min(0),
  page: z.int().min(1).max(1000),
  limit: z.int().min(1).max(100),
  totalPages: z.int().min(0),
});
const auditDetailsView = z.strictObject({
  event: metadataView,
  actorRef: z.string().nullable(),
  reasonCode: z
    .enum(['SECURITY', 'POLICY', 'EMPLOYMENT', 'DATA_CORRECTION', 'OPERATIONS'])
    .nullable(),
  purposeCode: z
    .enum(['CUSTOMER_SUPPORT', 'SECURITY_REVIEW', 'AUDIT_REVIEW'])
    .nullable(),
  changes: z.array(
    z.strictObject({
      field: z.enum([
        'status',
        'role',
        'warehouseId',
        'isStaffAssignmentEligible',
        'name',
        'isActive',
        'isServiceable',
        'deliveryZoneId',
        'imageFileId',
        'changedFields',
        'proofKind',
        'searchKind',
        'matched',
        'resultCount',
        'workState',
        'outcome',
        'purpose',
        'recoveryMarkerId',
        'revokedCount',
      ]),
      before: z.string().nullable().optional(),
      after: z.string().nullable().optional(),
    }),
  ),
});

@RequireAdminRelease('R1')
@Controller({ path: 'admin/audit-events', version: '1' })
export class AdminAuditController {
  constructor(private readonly audit: AdminAuditQueryService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    PermissionRegistry.AUDIT_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  )
  @ApiZodQuery(auditQuerySchema)
  @ApiZodResponse(200, metadataPage)
  listAuditEvents(
    @Query(auditInput(auditQuerySchema)) query: AuditQuery,
    @Req() request: AuthRequest,
  ): Promise<Page<AuditMetadata>> {
    return this.audit.listAuditEvents(request.authentication, query);
  }

  @Post(':eventId/details')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RequirePermission(
    PermissionRegistry.AUDIT_DETAILS_READ.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  )
  @RequireAdminRelease('R2')
  @ApiZodBody(auditPurposeInputSchema)
  @ApiZodResponse(200, auditDetailsView)
  readAuditDetails(
    @Param('eventId', auditInput(auditEventIdSchema)) eventId: string,
    @Body(auditInput(auditPurposeInputSchema)) input: AuditPurposeInput,
    @Query(auditInput(auditDetailsQuerySchema)) _query: Record<string, never>,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuditDetails> {
    return this.audit.readAuditDetails(
      request.authentication,
      AuditCorrelation.fromResponse(response),
      eventId,
      input,
    );
  }
}
