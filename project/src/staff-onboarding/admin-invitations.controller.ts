import { ApiHeader } from '@nestjs/swagger';
import { ApiZodBody, ApiZodResponse } from '../config/zod-swagger.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { WorkState } from '../customer/dto/admin-customer.dto.js';
import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuditCorrelation } from '../audit/audit-event.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import { RateLimit } from '../auth/http-rate-limiter.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import {
  AdminInvitations,
  invitationIssueInput,
  invitationReasonInput,
} from './admin-invitations.service.js';

const adminInvitation = () =>
  RequirePermission(
    PermissionRegistry.STAFF_CREATE.code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  );

function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new BadRequestException('Invalid Staff invitation request');
  return result.data;
}

function context(request: AuthRequest, response: Response) {
  return {
    authentication: request.authentication,
    request: AuditCorrelation.fromResponse(response),
  };
}

const invitationView = z.strictObject({
  id: z.uuid(),
  role: z.enum([
    RoleCode.ADMIN,
    RoleCode.OPERATIONS,
    RoleCode.INVENTORY,
    RoleCode.FIELD_TEAM_LEADER,
  ]),
  warehouseId: z.uuid().nullable(),
  emailMasked: z.string(),
  phoneMasked: z.string(),
  expiresAt: z.iso.datetime(),
  state: z.enum(['OPEN', 'ACCEPTED', 'EXPIRED', 'REVOKED', 'ACTIVATED']),
  provisioning: z.enum(WorkState),
  delivery: z.enum(WorkState),
  activatedUserId: z.uuid().nullable(),
});

@RequireAdminRelease('R1')
@Controller({ path: 'admin/staff-invitations', version: '1' })
export class AdminInvitationsController {
  constructor(private readonly invitations: AdminInvitations) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @adminInvitation()
  @RateLimit('staff-admin-write')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(invitationIssueInput)
  @ApiZodResponse(201, invitationView)
  async issueStaffInvitation(
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.invitations.issue(
      parse(invitationIssueInput, body),
      key,
      context(request, response),
    );
    response.setHeader('Location', `/v1/admin/staff-invitations/${result.id}`);
    return result;
  }

  @Get(':invitationId')
  @Header('Cache-Control', 'no-store')
  @adminInvitation()
  @RateLimit('staff-admin-read')
  @ApiZodResponse(200, invitationView)
  getStaffInvitation(
    @Param('invitationId', ParseUUIDPipe) id: string,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.invitations.get(id.toLowerCase(), context(request, response));
  }

  @Post(':invitationId/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @adminInvitation()
  @RateLimit('staff-admin-write')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(invitationReasonInput)
  @ApiZodResponse(200, invitationView)
  revokeStaffInvitation(
    @Param('invitationId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.invitations.revoke(
      id.toLowerCase(),
      parse(invitationReasonInput, body),
      key,
      context(request, response),
    );
  }

  @Post(':invitationId/reissue')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @adminInvitation()
  @RateLimit('staff-admin-write')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(invitationReasonInput)
  @ApiZodResponse(200, invitationView)
  reissueStaffInvitation(
    @Param('invitationId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.invitations.reissue(
      id.toLowerCase(),
      parse(invitationReasonInput, body),
      key,
      context(request, response),
    );
  }
}
