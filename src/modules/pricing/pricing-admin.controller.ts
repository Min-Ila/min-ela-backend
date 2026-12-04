import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtension,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiNotFoundResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import type { Response } from 'express';
import { DataSource } from 'typeorm';

import { AuditCorrelation } from '../../audit/audit-event.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { requireServerRequestId } from '../../common/require-server-request-id.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import {
  parsePricingDto,
  PriceRateListQuery,
  PricingAdminInputError,
  TaxRateListQuery,
} from './pricing-admin.dto.js';
import {
  PricingAdminGuard,
  RequirePricingAccess,
  requirePricingAuthorization,
} from './pricing-admin.guard.js';
import { PricingAdminQueries } from './pricing-admin-queries.js';
import {
  PricingRateCommands,
  type PriceRateCommandContext,
} from './pricing-rate-commands.js';
import { PRICING_UNITS, RATE_REGISTRY } from './rate-registry.js';

class RetireRateDto {
  @IsString()
  @Matches(/\S/)
  reason!: string;
}

const reference = {
  type: 'integer',
  minimum: 1,
  maximum: 2147483647,
  nullable: true,
};
const rateProperties = {
  rateType: { type: 'string', enum: Object.keys(RATE_REGISTRY) },
  componentId: reference,
  serviceId: reference,
  packageId: reference,
  deliveryZoneId: reference,
  amount: { type: 'string', example: '100.0000' },
  currencyCode: { type: 'string', enum: ['SYP'] },
  pricingUnit: { type: 'string', enum: [...PRICING_UNITS] },
};
const rateSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    ...rateProperties,
    effectiveFrom: { type: 'string', format: 'date-time' },
    effectiveTo: { type: 'string', format: 'date-time', nullable: true },
  },
};
const taxSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    code: { type: 'string' },
    name: { type: 'string' },
    ratePercent: { type: 'string' },
    effectiveFrom: { type: 'string', format: 'date-time' },
    effectiveTo: { type: 'string', format: 'date-time', nullable: true },
  },
};
const rateBody = {
  type: 'object',
  additionalProperties: false,
  required: ['rateType', 'amount', 'currencyCode', 'pricingUnit', 'reason'],
  properties: { ...rateProperties, reason: { type: 'string' } },
};
function envelope(data: object) {
  return {
    type: 'object',
    required: ['data', 'requestId'],
    properties: { data, requestId: { type: 'string', format: 'uuid' } },
  };
}
function pageSchema(item: object) {
  const base = envelope({ type: 'array', items: item });
  return {
    ...base,
    required: [...base.required, 'meta'],
    properties: {
      ...base.properties,
      meta: {
        type: 'object',
        required: ['page', 'limit', 'total', 'totalPages'],
        properties: {
          page: { type: 'integer' },
          limit: { type: 'integer' },
          total: { type: 'integer' },
          totalPages: { type: 'integer' },
        },
      },
    },
  };
}
function invalidInput(error: unknown): never {
  if (error instanceof PricingAdminInputError) {
    throw new BusinessException(
      'INVALID_RATE_INPUT',
      'Invalid pricing administration input',
      HttpStatus.BAD_REQUEST,
      error.fields.map((field) => ({ field })),
    );
  }
  throw error;
}
function commandContext(
  request: AuthRequest,
  response: Response,
  key: string | undefined,
): PriceRateCommandContext {
  const { access, revalidateStaffWrite } = requirePricingAuthorization(request);
  return {
    subject: access.auth0Id,
    actorId: access.userId,
    request: AuditCorrelation.fromResponse(response),
    idempotencyKey: key,
    revalidateAuthorization: revalidateStaffWrite,
  };
}

@ApiTags('Admin Pricing')
@ApiExtension('x-release-gate', 'pricing-approval')
@ApiExtension('x-release-open', false)
@ApiExtension('x-role', 'ADMIN')
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({
  description:
    'Eligible Admin Staff session, current TOTP and exact ALL grant required',
})
@ApiBadRequestResponse({ description: 'Invalid input or idempotency key' })
@UseGuards(PricingAdminGuard)
@Controller({ path: 'admin', version: '1' })
export class PricingAdminController {
  constructor(
    private readonly queries: PricingAdminQueries,
    private readonly commands: PricingRateCommands,
    private readonly source: DataSource,
  ) {}

  @Get('price-rates')
  @RequirePricingAccess(P.PRICING_RATES_READ.code)
  @ApiOperation({ summary: 'List price rate history' })
  @ApiQuery({
    name: 'rateType',
    required: false,
    enum: Object.keys(RATE_REGISTRY),
  })
  @ApiQuery({ name: 'serviceId', required: false, type: Number })
  @ApiQuery({ name: 'packageId', required: false, type: Number })
  @ApiQuery({ name: 'zoneId', required: false, type: Number })
  @ApiQuery({ name: 'currencyCode', required: false, enum: ['SYP'] })
  @ApiQuery({ name: 'activeAt', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ schema: pageSchema(rateSchema) })
  async listPriceRates(
    @Query() input: PriceRateListQuery,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    try {
      const { revalidateStaffWrite } = requirePricingAuthorization(request);
      const { items, ...meta } = await this.source.transaction(
        async (manager) => {
          await revalidateStaffWrite(manager);
          return this.queries.listPriceRates(input, manager);
        },
      );
      return { data: items, meta, requestId: requireServerRequestId(response) };
    } catch (error) {
      invalidInput(error);
    }
  }

  @Post('price-rates')
  @RequirePricingAccess(P.PRICING_RATES_CREATE.code)
  @ApiOperation({ summary: 'Create an immediately effective price rate' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: rateBody })
  @ApiCreatedResponse({ schema: envelope(rateSchema) })
  @ApiConflictResponse()
  @ApiUnprocessableEntityResponse()
  async create(
    @Body() input: unknown,
    @Req() request: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const context = commandContext(request, response, key);
    return {
      data: await this.commands.create(input, context),
      requestId: context.request.id,
    };
  }

  @Post('price-rates/:rateId/replace')
  @HttpCode(HttpStatus.OK)
  @RequirePricingAccess(P.PRICING_RATES_REPLACE.code)
  @ApiOperation({
    summary: 'Replace a current rate without changing its history',
  })
  @ApiParam({ name: 'rateId', type: String, format: 'uuid' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: rateBody })
  @ApiOkResponse({
    schema: envelope({
      type: 'object',
      required: ['retiredRateId', 'newRate'],
      properties: {
        retiredRateId: { type: 'string', format: 'uuid' },
        newRate: rateSchema,
      },
    }),
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  @ApiUnprocessableEntityResponse()
  async replace(
    @Param('rateId') rateId: string,
    @Body() input: unknown,
    @Req() request: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const context = commandContext(request, response, key);
    return {
      data: await this.commands.replace(rateId, input, context),
      requestId: context.request.id,
    };
  }

  @Post('price-rates/:rateId/retire')
  @HttpCode(HttpStatus.OK)
  @RequirePricingAccess(P.PRICING_RATES_RETIRE.code)
  @ApiOperation({
    summary: 'Retire a rate',
    description:
      'MVP rejects standalone retirement when no compatible alternative can be proven; use replace.',
  })
  @ApiParam({ name: 'rateId', type: String, format: 'uuid' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['reason'],
      properties: { reason: { type: 'string' } },
    },
  })
  @ApiConflictResponse({
    description: 'Replacement required or rate not current',
  })
  @ApiNotFoundResponse()
  async retire(
    @Param('rateId') rateId: string,
    @Body() input: unknown,
    @Req() request: AuthRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const context = commandContext(request, response, key);
    try {
      const { reason } = parsePricingDto(RetireRateDto, input);
      return await this.commands.retire(rateId, reason, context);
    } catch (error) {
      invalidInput(error);
    }
  }

  @Get('tax-rates')
  @RequirePricingAccess(P.PRICING_TAXES_READ.code)
  @ApiOperation({ summary: 'List tax rate history (read only)' })
  @ApiQuery({ name: 'code', required: false, type: String })
  @ApiQuery({ name: 'activeAt', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ schema: pageSchema(taxSchema) })
  async listTaxRates(
    @Query() input: TaxRateListQuery,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    try {
      const { revalidateStaffWrite } = requirePricingAuthorization(request);
      const { items, ...meta } = await this.source.transaction(
        async (manager) => {
          await revalidateStaffWrite(manager);
          return this.queries.listTaxRates(input, manager);
        },
      );
      return { data: items, meta, requestId: requireServerRequestId(response) };
    } catch (error) {
      invalidInput(error);
    }
  }
}
