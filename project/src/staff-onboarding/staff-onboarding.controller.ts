import { ApiHeader } from '@nestjs/swagger';
import { ApiZodBody, ApiZodResponse } from '../config/zod-swagger.js';
import {
  activationView,
  emailProofView,
  flowView,
  navigationView,
  otpSendView,
} from '../auth/staff-views.js';
import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuditCorrelation } from '../audit/audit-event.js';
import {
  AuthenticationIntent,
  StaffRestricted,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import { RateLimit } from '../auth/http-rate-limiter.js';
import {
  noStaffBody,
  restrictedFlow,
  staffInput,
  staffOtpCode,
} from '../auth/staff-auth.controller.js';
import { StaffBrowserFlows } from '../auth/staff-browser-flows.js';
import { StaffInteractiveAuth } from '../auth/staff-interactive-auth.js';
import { StaffActivation, activationInput } from './staff-activation.js';
import { StaffOnboardingCeremony } from './staff-onboarding-ceremony.js';

const acceptedToken = z.strictObject({ token: z.string().min(1).max(150) });
const emailProof = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('SEND') }),
  z.strictObject({ action: z.literal('VERIFY'), code: staffOtpCode }),
]);
const otpCode = z.strictObject({ code: staffOtpCode });
const onboarding = () =>
  StaffRestricted(AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED);

@RequireAdminRelease('R0')
@Controller({ path: 'staff-onboarding', version: '1' })
export class StaffOnboardingController {
  constructor(
    private readonly ceremony: StaffOnboardingCeremony,
    private readonly flows: StaffBrowserFlows,
    private readonly interactive: StaffInteractiveAuth,
    private readonly activation: StaffActivation,
  ) {}

  @Post('accept')
  @HttpCode(200)
  @onboarding()
  @RateLimit('staff-entry')
  @ApiZodBody(acceptedToken)
  @ApiZodResponse(200, flowView)
  async acceptStaffInvitation(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    const next = await this.ceremony.accept(
      flow,
      staffInput(acceptedToken, body).token,
      AuditCorrelation.fromResponse(response),
    );
    this.flows.sendCookie(response, next);
    return this.ceremony.view(next);
  }

  @Post('password')
  @HttpCode(200)
  @onboarding()
  @RateLimit('staff-entry')
  @ApiZodResponse(200, navigationView)
  startStaffPassword(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    staffInput(noStaffBody, body);
    return this.interactive.password(restrictedFlow(request, response));
  }

  @Post('email/proof')
  @HttpCode(200)
  @onboarding()
  @RateLimit('staff-proof-verify')
  @ApiZodBody(emailProof)
  @ApiZodResponse(200, emailProofView)
  async staffEmailProof(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    const input = staffInput(emailProof, body);
    if (input.action === 'SEND')
      return { state: 'SENT', ...(await this.ceremony.send(flow, 'EMAIL')) };
    await this.ceremony.verify(
      flow,
      'EMAIL',
      input.code,
      AuditCorrelation.fromResponse(response),
    );
    return { state: 'VERIFIED' };
  }

  @Post('phone/send-otp')
  @HttpCode(200)
  @onboarding()
  @RateLimit('staff-proof-send')
  @ApiZodResponse(200, otpSendView)
  sendStaffPhoneOtp(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    staffInput(noStaffBody, body);
    return this.ceremony.send(restrictedFlow(request, response), 'PHONE');
  }

  @Post('phone/verify-otp')
  @HttpCode(200)
  @onboarding()
  @RateLimit('staff-proof-verify')
  @ApiZodBody(otpCode)
  @ApiZodResponse(200, flowView)
  async verifyStaffPhoneOtp(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    await this.ceremony.verify(
      flow,
      'PHONE',
      staffInput(otpCode, body).code,
      AuditCorrelation.fromResponse(response),
    );
    return this.ceremony.view(flow);
  }

  @Post('activate')
  @onboarding()
  @RateLimit('staff-entry')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(activationInput)
  @ApiZodResponse(201, activationView)
  activateStaff(
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.activation.activate(
      restrictedFlow(request, response),
      staffInput(activationInput, body),
      key,
      AuditCorrelation.fromResponse(response),
    );
  }
}
