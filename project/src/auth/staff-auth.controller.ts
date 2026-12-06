import { ApiZodBody, ApiZodResponse } from '../config/zod-swagger.js';
import { ApiOperation } from '@nestjs/swagger';
import {
  challengeView,
  enrollmentView,
  flowView,
  navigationView,
  sessionView,
} from './staff-views.js';
import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Optional,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuditCorrelation } from '../audit/audit-event.js';
import { StaffOnboardingCeremony } from '../staff-onboarding/staff-onboarding-ceremony.js';
import {
  ActiveAccount,
  AuthenticationIntent,
  Public,
  StaffRestricted,
} from './access-policy.js';
import type { AuthRequest } from './auth-request.interface.js';
import { HttpRateLimiter, RateLimit } from './http-rate-limiter.js';
import { setStaffCeremonyHeaders } from './staff-browser.js';
import { InvalidStaffFlow, StaffBrowserFlows } from './staff-browser-flows.js';
import { StaffInteractiveAuth } from './staff-interactive-auth.js';
import { StaffMfaEnrollment } from './staff-mfa-enrollment.js';
import { StaffRecoveryEnrollment } from './staff-recovery-enrollment.js';
import { StaffSessions } from './staff-sessions.js';

const loginInput = z.strictObject({
  destination: z.enum(['HOME', 'ONBOARDING']).optional(),
});
const state = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const callbackInput = z.union([
  z.strictObject({ state, code: z.string().min(1).max(4096) }),
  z.strictObject({ state, error: z.string().regex(/^[a-z_]{1,80}$/) }),
]);
export const noStaffBody = z.union([z.undefined(), z.strictObject({})]);
export const staffOtpCode = z.string().regex(/^\d{6}$/);
const challengeCode = z.strictObject({
  challengeId: z.uuid(),
  code: staffOtpCode,
});

export function staffInput<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException('Invalid Staff request');
  return result.data;
}

export function restrictedFlow(request: AuthRequest, response: Response) {
  setStaffCeremonyHeaders(response);
  if (!request.staffFlow || request.authentication?.kind !== 'staff-restricted')
    throw new UnauthorizedException('Staff flow is unavailable');
  return request.staffFlow;
}

@RequireAdminRelease('R0')
@Controller({ path: 'staff-auth', version: '1' })
export class StaffAuthController {
  constructor(
    private readonly flows: StaffBrowserFlows,
    private readonly interactive: StaffInteractiveAuth,
    private readonly onboarding: StaffOnboardingCeremony,
    private readonly limiter: HttpRateLimiter,
  ) {}

  @Get('context')
  @Public()
  @RateLimit('staff-entry')
  @ApiOperation({ security: [{ staffFlow: [] }, {}] })
  @ApiZodResponse(200, flowView)
  async staffFlow(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = await this.flows.browser(request, response, 'context');
    try {
      return await this.onboarding.view(flow);
    } catch (error) {
      if (!(error instanceof InvalidStaffFlow)) throw error;
      return this.onboarding.view(await this.flows.restart(response, flow));
    }
  }

  @Post('login')
  @HttpCode(200)
  @Public()
  @RateLimit('staff-login')
  @ApiOperation({ security: [{ staffFlow: [], staffCsrf: [] }] })
  @ApiZodBody(loginInput, false)
  @ApiZodResponse(200, navigationView)
  async staffLogin(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = await this.flows.browser(request, response, 'unsafe');
    await this.limiter.checkIdentity(
      'staff-login',
      flow.state.invitation?.id ?? flow.state.id,
      response,
    );
    const input = staffInput(loginInput, body === undefined ? {} : body);
    return this.interactive.start(flow, input.destination);
  }

  @Get('callback')
  @HttpCode(303)
  @Public()
  @RateLimit('staff-entry')
  @ApiOperation({ security: [{ staffFlow: [] }] })
  async staffCallback(
    @Query() query: unknown,
    @Req() request: AuthRequest,
    @Res() response: Response,
  ) {
    const flow = await this.flows.browser(request, response, 'callback');
    const input = staffInput(callbackInput, query);
    await this.limiter.checkIdentity(
      'staff-entry',
      flow.state.login?.id ?? flow.state.id,
      response,
    );
    const result = await this.interactive.callback(
      flow,
      input.state,
      input,
      AuditCorrelation.fromResponse(response),
    );
    if (result.next) this.flows.sendCookie(response, result.next);
    response.redirect(303, result.redirect);
  }
}

@RequireAdminRelease('R0')
@Controller({ path: 'staff-auth/totp', version: '1' })
export class StaffMfaController {
  constructor(
    private readonly enrollment: StaffMfaEnrollment,
    private readonly sessions: StaffSessions,
    private readonly onboarding: StaffOnboardingCeremony,
    private readonly limiter: HttpRateLimiter,
    @Optional() private readonly recovery?: StaffRecoveryEnrollment,
  ) {}

  @Post('enrollment')
  @HttpCode(200)
  @StaffRestricted(AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED)
  @RateLimit('staff-proof-send')
  @ApiZodResponse(200, enrollmentView)
  async startTotpEnrollment(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    staffInput(noStaffBody, body);
    await this.limiter.checkIdentity(
      'staff-proof-send',
      `totp-enroll:${flow.state.proven?.subject ?? flow.state.id}`,
      response,
    );
    if (flow.state.proven?.account?.recoveryMarkerId) {
      if (!this.recovery)
        throw new UnauthorizedException('Staff enrollment is unavailable');
      return this.recovery.start(flow);
    }
    return this.enrollment.start(flow);
  }

  @Post('enrollment/confirm')
  @HttpCode(200)
  @StaffRestricted(AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED)
  @RateLimit('staff-proof-verify')
  @ApiZodBody(challengeCode)
  @ApiZodResponse(200, flowView)
  async confirmTotpEnrollment(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    const input = staffInput(challengeCode, body);
    await this.limiter.checkIdentity(
      'staff-proof-verify',
      `totp-enroll:${flow.state.proven?.subject ?? flow.state.id}`,
      response,
    );
    if (flow.state.proven?.account?.recoveryMarkerId) {
      if (!this.recovery)
        throw new UnauthorizedException('Staff enrollment is unavailable');
      return this.onboarding.view(
        await this.recovery.confirm(
          flow,
          input.challengeId,
          input.code,
          AuditCorrelation.fromResponse(response),
        ),
      );
    }
    return this.onboarding.view(
      await this.enrollment.confirm(
        flow,
        input.challengeId,
        input.code,
        AuditCorrelation.fromResponse(response),
      ),
    );
  }

  @Post('challenge')
  @HttpCode(200)
  @StaffRestricted(AuthenticationIntent.STAFF_MFA_RESTRICTED)
  @RateLimit('staff-entry')
  @ApiZodResponse(200, challengeView)
  async staffTotpChallenge(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    staffInput(noStaffBody, body);
    await this.limiter.checkIdentity(
      'staff-entry',
      `totp-attempt:${flow.state.proven?.attemptId ?? flow.state.id}`,
      response,
    );
    return this.sessions.challenge(flow);
  }

  @Post('verify')
  @HttpCode(200)
  @StaffRestricted(AuthenticationIntent.STAFF_MFA_RESTRICTED)
  @RateLimit('staff-proof-verify')
  @ApiZodBody(challengeCode)
  @ApiZodResponse(200, sessionView)
  async verifyStaffTotp(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const flow = restrictedFlow(request, response);
    const input = staffInput(challengeCode, body);
    await this.limiter.checkIdentity(
      'staff-proof-verify',
      `totp-login:${flow.state.proven?.subject ?? flow.state.id}`,
      response,
    );
    const result = await this.sessions.verify(
      flow,
      input.challengeId,
      input.code,
      AuditCorrelation.fromResponse(response),
    );
    this.sessions.issueCookie(response, result.credential, result.expiresAt);
    return result.view;
  }
}

@RequireAdminRelease('R0')
@Controller({ path: 'staff-auth/session', version: '1' })
export class StaffSessionController {
  constructor(private readonly sessions: StaffSessions) {}

  @Get()
  @ActiveAccount(AuthenticationIntent.STAFF_PROTECTED)
  @RateLimit('staff-session')
  @ApiZodResponse(200, sessionView)
  getStaffSession(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.sessions.inspect(request, response, false);
  }

  @Post('continue')
  @HttpCode(200)
  @ActiveAccount(AuthenticationIntent.STAFF_PROTECTED)
  @RateLimit('staff-session')
  @ApiZodResponse(200, sessionView)
  continueStaffSession(
    @Body() body: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    staffInput(noStaffBody, body);
    return this.sessions.inspect(request, response, true);
  }

  @Delete()
  @HttpCode(204)
  @StaffRestricted(AuthenticationIntent.SESSION_REVOCATION_RESTRICTED)
  @RateLimit('staff-session')
  async logoutStaff(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.sessions.logout(
      request,
      response,
      AuditCorrelation.fromResponse(response),
    );
  }
}
