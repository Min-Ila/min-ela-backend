import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AuditCorrelation } from '../audit/audit-event.js';
import { IdentityOnly } from '../auth/access-policy.js';
import { CurrentIdentity } from '../auth/current-identity.decorator.js';
import { RateLimit } from '../auth/http-rate-limiter.js';
import type { JwtIdentity } from '../auth/jwt-identity.interface.js';
import { ApiIamOperation } from '../config/swagger-iam.js';
import { OtpSendView, OtpVerifiedView } from '../otp/otp-response.dto.js';
import { MeView } from '../users/dto/account.dto.js';
import { CustomerService } from './customer.service.js';
import {
  ProvisionCustomerDto,
  RegistrationPhoneDto,
  RegistrationStatusDto,
  RegistrationStatusView,
  VerifyRegistrationPhoneDto,
} from './dto/registration.dto.js';

const registrationErrors = [400, 401, 403, 409, 429, 502, 503] as const;

@ApiTags('Customer registration')
@ApiBearerAuth()
@Controller('auth')
export class CustomerController {
  constructor(private readonly customers: CustomerService) {}

  @Post('registration-status')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @IdentityOnly()
  @RateLimit('registration')
  @ApiBody({ required: false, type: RegistrationStatusDto })
  @ApiIamOperation(
    'Read the next customer registration step',
    200,
    RegistrationStatusView,
    [400, 401, 403, 429, 502, 503],
    {
      description:
        'Requires an eligible customer application and provider identity. The optional phone checks for existing verification.',
    },
  )
  status(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: RegistrationStatusDto,
  ) {
    return this.customers.registrationStatus(identity, body.phone);
  }

  @Post('phone/send-otp')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @IdentityOnly()
  @RateLimit('otp-send')
  @ApiIamOperation(
    'Send a registration phone code',
    200,
    OtpSendView,
    registrationErrors,
  )
  sendOtp(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: RegistrationPhoneDto,
  ) {
    return this.customers.sendOtp(identity, body.phone);
  }

  @Post('phone/verify-otp')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @IdentityOnly()
  @RateLimit('otp-verify')
  @ApiIamOperation(
    'Verify a registration phone code',
    200,
    OtpVerifiedView,
    registrationErrors,
  )
  async verifyOtp(
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: VerifyRegistrationPhoneDto,
  ) {
    await this.customers.verifyOtp(identity, body.phone, body.code);
    return { status: 'verified' };
  }

  @Post('provision')
  @Header('Cache-Control', 'no-store')
  @IdentityOnly()
  @RateLimit('registration')
  @ApiIamOperation(
    'Provision the verified customer account',
    201,
    MeView,
    registrationErrors,
    {
      idempotent: true,
      description:
        'Requires a verified provider email and registration phone proof. A matching committed request returns the original registration names and current contacts.',
    },
  )
  async provision(
    @CurrentIdentity() identity: JwtIdentity,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: ProvisionCustomerDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.customers.provision(
      identity,
      key,
      body,
      AuditCorrelation.fromResponse(response),
    );
    response.status(result.status);
    return result.body;
  }
}
