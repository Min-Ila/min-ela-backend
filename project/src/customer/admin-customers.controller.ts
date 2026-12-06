import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Injectable,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

import {
  AuditCorrelation,
  customerDisclosurePurposes,
} from '../audit/audit-event.js';
import {
  AccessPolicy,
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import {
  PermissionRegistry,
  type PermissionCode,
} from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { UserStatus } from '../users/user-status.enum.js';
import { AdminCustomerDirectoryService } from './admin-customer-directory.service.js';
import {
  AdminCustomerDisclosureService,
  customerDisclosurePermission,
} from './admin-customer-disclosure.service.js';
import {
  addressReadSchema,
  AdminAddressViewPage,
  ContactRevealView,
  contactSearchQuerySchema,
  contactSearchSchema,
  ContactSearchView,
  CustomerUserIdParams,
  CustomerView,
  CustomerViewPage,
  DirectoryQuery,
  disclosureInput,
  disclosureUserIdSchema,
  purposeSchema,
  type AddressReadRequest,
  type ContactSearchInput,
  type PurposeInput,
} from './dto/admin-customer.dto.js';

const requireAdminPermission = (permission: PermissionCode) =>
  RequirePermission(
    permission,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  );

const purposeProperty = {
  type: 'string',
  enum: [...customerDisclosurePurposes],
};

@Injectable()
class AdminCustomerAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.get(AccessPolicy, context.getHandler());
    const { authentication, access } = context
      .switchToHttp()
      .getRequest<AuthRequest>();

    // The global guard resolves admission and the persisted grant first.
    if (
      policy?.kind !== 'permission' ||
      policy.intent !== AuthenticationIntent.STAFF_PROTECTED ||
      authentication?.kind !== 'staff-session' ||
      authentication.account.status !== UserStatus.ACTIVE ||
      authentication.account.role?.code !== RoleCode.ADMIN ||
      access?.role !== RoleCode.ADMIN ||
      access.userId !== authentication.account.id ||
      access.roleId !== authentication.account.roleId ||
      access.roleId !== authentication.account.role.id ||
      access.permission !== policy.code ||
      access.scope !== PermissionScope.ALL
    ) {
      throw new ForbiddenException();
    }

    return true;
  }
}

@ApiTags('Admin Customers')
@ApiUnauthorizedResponse({ description: 'Invalid credential header' })
@ApiForbiddenResponse({
  description:
    'Active Staff ADMIN with the operation-specific ALL grant required',
})
@UseGuards(AdminCustomerAccessGuard)
@RequireAdminRelease('R1')
@Controller({ path: 'admin/customers', version: '1' })
export class AdminCustomersController {
  constructor(
    private readonly directory: AdminCustomerDirectoryService,
    private readonly disclosure: AdminCustomerDisclosureService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @requireAdminPermission(PermissionRegistry.USERS_READ.code)
  @ApiOperation({ summary: 'List Customers in the safe directory' })
  @ApiOkResponse({ type: CustomerViewPage })
  @ApiBadRequestResponse({ description: 'Invalid directory query' })
  listCustomers(@Query() query: DirectoryQuery): Promise<CustomerViewPage> {
    return this.directory.listCustomers(query);
  }

  @Get(':userId')
  @Header('Cache-Control', 'no-store')
  @requireAdminPermission(PermissionRegistry.USERS_READ.code)
  @ApiOperation({ summary: 'Read a safe Customer view' })
  @ApiOkResponse({ type: CustomerView })
  @ApiBadRequestResponse({ description: 'Invalid Customer UUID' })
  @ApiNotFoundResponse({ description: 'Customer was not found' })
  getCustomer(
    @Param() { userId }: CustomerUserIdParams,
  ): Promise<CustomerView> {
    return this.directory.getCustomer(userId);
  }

  @Post('contact-search')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @requireAdminPermission(customerDisclosurePermission.search)
  @ApiOperation({ summary: 'Search for an exact Customer contact' })
  @ApiBody({
    schema: {
      oneOf: [
        { kind: 'EMAIL', maxLength: 254 },
        { kind: 'PHONE', maxLength: 40 },
      ].map(({ kind, maxLength }) => ({
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'value', 'purpose'],
        properties: {
          kind: { type: 'string', enum: [kind] },
          value: { type: 'string', minLength: 1, maxLength, writeOnly: true },
          purpose: purposeProperty,
        },
      })),
    },
  })
  @ApiOkResponse({ type: ContactSearchView })
  @ApiBadRequestResponse({ description: 'Invalid contact search input' })
  @RequireAdminRelease('R2')
  searchCustomerContact(
    @Body(disclosureInput(contactSearchSchema)) input: ContactSearchInput,
    @Query(disclosureInput(contactSearchQuerySchema)) _query: unknown,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ContactSearchView> {
    return this.disclosure.searchCustomerContact(
      request.authentication,
      AuditCorrelation.fromResponse(response),
      input,
    );
  }

  @Post(':userId/contact-reveal')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @requireAdminPermission(customerDisclosurePermission.reveal)
  @ApiOperation({ summary: 'Reveal a Customer email and phone' })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['purpose'],
      properties: { purpose: purposeProperty },
    },
  })
  @ApiOkResponse({ type: ContactRevealView })
  @ApiBadRequestResponse({ description: 'Invalid UUID or disclosure purpose' })
  @ApiNotFoundResponse({ description: 'Customer was not found' })
  @RequireAdminRelease('R2')
  revealCustomerContact(
    @Param('userId', disclosureInput(disclosureUserIdSchema)) userId: string,
    @Body(disclosureInput(purposeSchema)) input: PurposeInput,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ContactRevealView> {
    return this.disclosure.revealCustomerContact(
      request.authentication,
      AuditCorrelation.fromResponse(response),
      userId,
      input,
    );
  }

  @Post(':userId/addresses/read')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @requireAdminPermission(customerDisclosurePermission.addresses)
  @ApiOperation({ summary: 'Read an approved page of Customer addresses' })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['purpose'],
      properties: {
        purpose: purposeProperty,
        page: { type: 'integer', minimum: 1, maximum: 1000, default: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
    },
  })
  @ApiOkResponse({ type: AdminAddressViewPage })
  @ApiBadRequestResponse({ description: 'Invalid UUID or address read input' })
  @ApiNotFoundResponse({ description: 'Customer was not found' })
  @RequireAdminRelease('R2')
  readCustomerAddresses(
    @Param('userId', disclosureInput(disclosureUserIdSchema)) userId: string,
    @Body(disclosureInput(addressReadSchema)) input: AddressReadRequest,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminAddressViewPage> {
    return this.disclosure.readCustomerAddresses(
      request.authentication,
      AuditCorrelation.fromResponse(response),
      userId,
      input,
    );
  }
}
