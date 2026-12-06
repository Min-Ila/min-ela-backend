import { ApiHeader } from '@nestjs/swagger';
import {
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../config/zod-swagger.js';
import { RequireAdminRelease } from '../admin/admin-release.js';
import {
  HttpStatus,
  Header,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  AuditCorrelation,
  warehouseEligibilityReasons,
} from '../audit/audit-event.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { WarehouseReferences } from './warehouse-references.service.js';

const bigintId = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807');
const boolQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');
const integerQuery = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(1).max(max))
    .default(fallback);
export const warehouseQuery = z.strictObject({
  areaId: bigintId.optional(),
  isActive: boolQuery.optional(),
  isStaffAssignmentEligible: boolQuery.optional(),
  page: integerQuery(1000, 1),
  limit: integerQuery(100, 20),
});
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // oxlint-disable-next-line eslint/no-control-regex -- Warehouse names reject NUL and surrogates.
    .refine((value) => !/[\u0000\p{Cs}]/u.test(value));
const coordinate = (min: number, max: number) =>
  z
    .number()
    .min(min)
    .max(max)
    .refine((value) => Number(value.toFixed(6)) === value);
const descriptiveFields = { name: text(150), addressLine: text(500) };
export const warehouseCreate = z
  .strictObject({
    code: z
      .string()
      .max(30)
      .regex(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/),
    ...descriptiveFields,
    areaId: bigintId,
    latitude: coordinate(-90, 90).nullable().optional(),
    longitude: coordinate(-180, 180).nullable().optional(),
  })
  .refine((value) => (value.latitude == null) === (value.longitude == null));
export const warehouseEdit = z
  .strictObject(descriptiveFields)
  .partial()
  .refine(
    (value) => value.name !== undefined || value.addressLine !== undefined,
  );
export const warehouseEligibility = z.strictObject({
  isStaffAssignmentEligible: z.boolean(),
  reason: z.enum(warehouseEligibilityReasons),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new BusinessException(
      'VALIDATION_ERROR',
      'Invalid warehouse request',
      HttpStatus.BAD_REQUEST,
    );
  return parsed.data;
}

const permission = (
  code:
    | typeof PermissionRegistry.WAREHOUSES_READ.code
    | typeof PermissionRegistry.WAREHOUSES_CREATE.code
    | typeof PermissionRegistry.WAREHOUSES_UPDATE.code,
) =>
  RequirePermission(
    code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  );

const warehouseView = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  addressLine: z.string(),
  areaId: bigintId,
  latitude: coordinate(-90, 90).nullable(),
  longitude: coordinate(-180, 180).nullable(),
  isActive: z.boolean(),
  isStaffAssignmentEligible: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const warehousePage = z.strictObject({
  items: z.array(warehouseView).max(100),
  total: z.int().min(0),
  page: z.int().min(1).max(1000),
  limit: z.int().min(1).max(100),
  totalPages: z.int().min(0),
});

@RequireAdminRelease('R7')
@Controller({ path: 'admin/warehouses', version: '1' })
export class AdminWarehousesController {
  constructor(private readonly references: WarehouseReferences) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @permission(PermissionRegistry.WAREHOUSES_READ.code)
  @ApiZodQuery(warehouseQuery)
  @ApiZodResponse(200, warehousePage)
  list(@Query() query: unknown) {
    return this.references.list(parse(warehouseQuery, query));
  }

  @Get(':warehouseId')
  @Header('Cache-Control', 'no-store')
  @permission(PermissionRegistry.WAREHOUSES_READ.code)
  @ApiZodResponse(200, warehouseView)
  get(@Param('warehouseId', ParseUUIDPipe) id: string) {
    return this.references.get(id);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @permission(PermissionRegistry.WAREHOUSES_CREATE.code)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(warehouseCreate)
  @ApiZodResponse(201, warehouseView)
  async create(
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.references.create(
      parse(warehouseCreate, body),
      key,
      request.authentication,
      AuditCorrelation.fromResponse(response),
    );
    response.setHeader('Location', `/v1/admin/warehouses/${result.id}`);
    return result;
  }

  @Patch(':warehouseId')
  @Header('Cache-Control', 'no-store')
  @permission(PermissionRegistry.WAREHOUSES_UPDATE.code)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(warehouseEdit)
  @ApiZodResponse(200, warehouseView)
  edit(
    @Param('warehouseId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.references.edit(
      id.toLowerCase(),
      parse(warehouseEdit, body),
      key,
      request.authentication,
      AuditCorrelation.fromResponse(response),
    );
  }
}

@RequireAdminRelease('R8')
@Controller({ path: 'admin/warehouses', version: '1' })
export class AdminWarehouseEligibilityController {
  constructor(private readonly references: WarehouseReferences) {}

  @Patch(':warehouseId/assignment-eligibility')
  @Header('Cache-Control', 'no-store')
  @permission(PermissionRegistry.WAREHOUSES_UPDATE.code)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  })
  @ApiZodBody(warehouseEligibility)
  @ApiZodResponse(200, warehouseView)
  setEligibility(
    @Param('warehouseId', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.references.setEligibility(
      id.toLowerCase(),
      parse(warehouseEligibility, body),
      key,
      request.authentication,
      AuditCorrelation.fromResponse(response),
    );
  }
}
