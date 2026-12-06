import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  Res,
  applyDecorators,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { AuditCorrelation } from '../audit/audit-event.js';
import { RequirePermission } from '../auth/access-policy.js';
import type { AccessContext } from '../auth/auth-request.interface.js';
import { CurrentAccess } from '../auth/current-access.decorator.js';
import { CurrentIdentity } from '../auth/current-identity.decorator.js';
import { RateLimit } from '../auth/http-rate-limiter.js';
import type { JwtIdentity } from '../auth/jwt-identity.interface.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { ApiIamOperation } from '../config/swagger-iam.js';
import { OtpSendView, OtpVerifiedView } from '../otp/otp-response.dto.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { CONTACT_PERMISSION, ContactService } from './contact.service.js';
import {
  ContactSyncDto,
  EmailSyncStartDto,
  EmailSyncView,
  PhoneChangedView,
  PhoneChangeStartedView,
  PhoneChangeStartDto,
  PhoneOperationDto,
  VerifyContactPhoneDto,
} from './dto/contact.dto.js';

const errors = [400, 401, 403, 409, 429, 502, 503] as const;
const phoneAccess =
  'Requires account.contacts.sync (OWN) and an active CUSTOMER account. Password users need recent Auth0 password evidence. Enabled Google and Apple users verify their registered phone for this operation.';
const contactAccess = (rate: Parameters<typeof RateLimit>[0]) =>
  applyDecorators(
    HttpCode(200),
    Header('Cache-Control', 'no-store'),
    RequirePermission(CONTACT_PERMISSION, [PermissionScope.OWN]),
    RateLimit(rate),
  );

@ApiTags('Account contacts')
@ApiBearerAuth()
@Controller('me')
export class ContactController {
  constructor(private readonly contacts: ContactService) {}

  @Post('contacts/sync')
  @contactAccess('authentication')
  @ApiBody({
    required: false,
    schema: {
      oneOf: [
        { type: 'object', additionalProperties: false, example: {} },
        { $ref: getSchemaPath(VerifyContactPhoneDto) },
      ],
    },
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Required when confirming a Google email sync with operationId and code.',
  })
  @ApiIamOperation(
    'Synchronize the verified Auth0 email',
    200,
    EmailSyncView,
    errors,
    {
      description:
        'Requires account.contacts.sync (OWN). Send an empty body for a no-op check or a password-authorized update. To confirm an enabled Google email sync, send operationId and code with Idempotency-Key.',
    },
  )
  sync(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: ContactSyncDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (
      Array.isArray(body) ||
      (body?.operationId === undefined) !== (body?.code === undefined)
    ) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Validation failed',
        HttpStatus.BAD_REQUEST,
        [
          {
            field: 'body',
            message: 'Send an empty object or both operationId and code',
          },
        ],
      );
    }
    const auditRequest = AuditCorrelation.fromResponse(response);
    if (body?.operationId !== undefined && body.code !== undefined) {
      return this.contacts.confirmEmail(
        { identity, access },
        body.operationId,
        body.code,
        key,
        auditRequest,
      );
    }
    return this.contacts.syncEmail({ identity, access }, auditRequest);
  }

  @Post('contacts/email/send-otp')
  @contactAccess('otp-send')
  @ApiBody({ required: false, type: EmailSyncStartDto })
  @ApiIamOperation(
    'Send a code to the registered phone for Google email sync',
    200,
    PhoneChangeStartedView,
    errors,
    {
      description:
        'Requires enabled Google email sync. Supply operationId only to resend the same challenge.',
    },
  )
  sendEmailOtp(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: EmailSyncStartDto,
  ) {
    if (Array.isArray(body)) {
      throw new BusinessException(
        'VALIDATION_ERROR',
        'Validation failed',
        HttpStatus.BAD_REQUEST,
        [{ field: 'body', message: 'Send an empty object or an operationId' }],
      );
    }
    return this.contacts.sendEmailOtp({ identity, access }, body?.operationId);
  }

  @Post('phone/current/send-otp')
  @contactAccess('otp-send')
  @ApiIamOperation(
    'Send a code to the registered phone',
    200,
    PhoneChangeStartedView,
    errors,
    { description: phoneAccess },
  )
  sendCurrent(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: PhoneChangeStartDto,
  ) {
    return this.contacts.sendCurrent(
      { identity, access },
      body.newPhone,
      body.operationId,
    );
  }

  @Post('phone/current/verify-otp')
  @contactAccess('otp-verify')
  @ApiIamOperation(
    'Verify the registered phone',
    200,
    OtpVerifiedView,
    errors,
    { description: phoneAccess },
  )
  verifyCurrent(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: VerifyContactPhoneDto,
  ) {
    return this.contacts.verifyPhone(
      { identity, access },
      body.operationId,
      body.code,
      'PHONE_CHANGE_CURRENT',
    );
  }

  @Post('phone/send-otp')
  @contactAccess('otp-send')
  @ApiIamOperation(
    'Send a code to the proposed new phone',
    200,
    OtpSendView,
    errors,
    { description: phoneAccess },
  )
  sendNew(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: PhoneOperationDto,
  ) {
    return this.contacts.sendNew({ identity, access }, body.operationId);
  }

  @Post('phone/verify-otp')
  @contactAccess('otp-verify')
  @ApiIamOperation(
    'Verify the proposed new phone',
    200,
    OtpVerifiedView,
    errors,
    { description: phoneAccess },
  )
  verifyNew(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Body() body: VerifyContactPhoneDto,
  ) {
    return this.contacts.verifyPhone(
      { identity, access },
      body.operationId,
      body.code,
      'PHONE_CHANGE_NEW',
    );
  }

  @Post('phone/change')
  @contactAccess('authentication')
  @ApiIamOperation(
    'Confirm the verified phone change',
    200,
    PhoneChangedView,
    errors,
    {
      description: `${phoneAccess} A previously committed result can replay with current authorization and the same key and operation ID.`,
      idempotent: true,
    },
  )
  change(
    @CurrentAccess() access: AccessContext,
    @CurrentIdentity() identity: JwtIdentity,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: PhoneOperationDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.contacts.changePhone(
      { identity, access },
      body.operationId,
      key,
      AuditCorrelation.fromResponse(response),
    );
  }
}
