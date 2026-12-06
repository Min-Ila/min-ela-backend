import {
  ApiZodBody,
  ApiZodQuery,
  ApiZodResponse,
} from '../config/zod-swagger.js';
import { UserStatus } from '../users/user-status.enum.js';
import { RequireAdminRelease } from './admin-release.js';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuditCorrelation } from '../audit/audit-event.js';
import {
  AuthenticationIntent,
  RequirePermission,
} from '../auth/access-policy.js';
import type { AuthRequest } from '../auth/auth-request.interface.js';
import {
  disclosureInput,
  WorkState,
} from '../customer/dto/admin-customer.dto.js';
import {
  PermissionRegistry,
  type PermissionCode,
} from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RateLimit } from '../auth/http-rate-limiter.js';
import {
  AdminAccounts,
  assignWarehouse,
  changeRole,
  reasonCommand,
  staffQuery,
  staffRole,
  suspendCustomer,
} from './admin-accounts.service.js';
import { z } from 'zod';

const admin = (code: PermissionCode) =>
  RequirePermission(
    code,
    [PermissionScope.ALL],
    AuthenticationIntent.STAFF_PROTECTED,
  );
const status = () => admin(PermissionRegistry.USERS_STATUS_UPDATE.code);
const userId = () => Param('userId', ParseUUIDPipe);
const key = () => Headers('idempotency-key');
const documentedKey = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,200}$' },
  });
type Reason = z.infer<typeof reasonCommand>;

const lifecycleView = z.strictObject({
  id: z.uuid(),
  status: z.enum(UserStatus),
  providerOperation: z.enum(WorkState),
});
const staffView = lifecycleView.extend({
  firstName: z.string(),
  lastName: z.string(),
  createdAt: z.iso.datetime(),
  employeeNumber: z.string().regex(/^[1-9][0-9]{0,18}$/),
  role: staffRole,
  warehouseId: z.uuid().nullable(),
});
const staffPage = z.strictObject({
  items: z.array(staffView).max(100),
  total: z.int().min(0),
  page: z.int().min(1).max(1000),
  limit: z.int().min(1).max(100),
  totalPages: z.int().min(0),
});

@ApiTags('Admin - Staff')
@RequireAdminRelease('R1')
@Controller({ path: 'admin/staff', version: '1' })
export class AdminStaffDirectoryController {
  constructor(private readonly accounts: AdminAccounts) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'listStaff' })
  @admin(PermissionRegistry.USERS_READ.code)
  @RateLimit('staff-admin-read')
  @ApiZodQuery(staffQuery)
  @ApiZodResponse(200, staffPage)
  listStaff(
    @Query(disclosureInput(staffQuery)) query: z.infer<typeof staffQuery>,
  ) {
    return this.accounts.listStaff(query);
  }

  @Get(':userId')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'getStaff' })
  @admin(PermissionRegistry.USERS_READ.code)
  @RateLimit('staff-admin-read')
  @ApiZodResponse(200, staffView)
  getStaff(@userId() id: string) {
    return this.accounts.getStaff(id.toLowerCase());
  }
}

@ApiTags('Admin - Staff')
@RequireAdminRelease('R8')
@Controller({ path: 'admin/staff', version: '1' })
export class AdminStaffAssignmentsController {
  constructor(private readonly accounts: AdminAccounts) {}

  @Patch(':userId/role')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'changeStaffRole' })
  @admin(PermissionRegistry.STAFF_ROLE_UPDATE.code)
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(changeRole)
  @ApiZodResponse(200, staffView)
  changeStaffRole(
    @userId() id: string,
    @Body(disclosureInput(changeRole)) input: z.infer<typeof changeRole>,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'role', ...input },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }

  @Patch(':userId/warehouse')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'assignStaffWarehouse' })
  @admin(PermissionRegistry.STAFF_WAREHOUSE_UPDATE.code)
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(assignWarehouse)
  @ApiZodResponse(200, staffView)
  assignStaffWarehouse(
    @userId() id: string,
    @Body(disclosureInput(assignWarehouse))
    input: z.infer<typeof assignWarehouse>,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      {
        kind: 'warehouse',
        ...input,
        warehouseId: input.warehouseId?.toLowerCase() ?? null,
      },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }
}

@ApiTags('Admin - Staff')
@RequireAdminRelease('R1')
@Controller({ path: 'admin/staff', version: '1' })
export class AdminStaffLifecycleController {
  constructor(private readonly accounts: AdminAccounts) {}

  @Post(':userId/suspend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'suspendStaff' })
  @status()
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(reasonCommand)
  @ApiZodResponse(200, lifecycleView)
  suspendStaff(
    @userId() id: string,
    @Body(disclosureInput(reasonCommand)) input: Reason,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'suspendStaff', ...input },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }

  @Post(':userId/deactivate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'deactivateStaff' })
  @status()
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(reasonCommand)
  @ApiZodResponse(200, lifecycleView)
  deactivateStaff(
    @userId() id: string,
    @Body(disclosureInput(reasonCommand)) input: Reason,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'deactivateStaff', ...input },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }
}

@ApiTags('Admin - Staff')
@RequireAdminRelease('R9')
@Controller({ path: 'admin/staff', version: '1' })
export class AdminStaffReactivationController {
  constructor(private readonly accounts: AdminAccounts) {}

  @Post(':userId/reactivate')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'reactivateStaff' })
  @status()
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(reasonCommand)
  @ApiZodResponse(202, lifecycleView)
  async reactivateStaff(
    @userId() id: string,
    @Body(disclosureInput(reasonCommand)) input: Reason,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'reactivateStaff', ...input },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
    res.setHeader('Location', `/v1/admin/staff/${id.toLowerCase()}`);
    return result;
  }
}

@ApiTags('Admin - Customers')
@RequireAdminRelease('R1')
@Controller({ path: 'admin/customers', version: '1' })
export class AdminCustomerLifecycleController {
  constructor(private readonly accounts: AdminAccounts) {}

  @Post(':userId/suspend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'suspendCustomer' })
  @status()
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(suspendCustomer)
  @ApiZodResponse(200, lifecycleView)
  suspendCustomer(
    @userId() id: string,
    @Body(disclosureInput(suspendCustomer))
    input: z.infer<typeof suspendCustomer>,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'suspendCustomer', reason: input.reason },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }

  @Post(':userId/deactivate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'deactivateCustomer' })
  @status()
  @RateLimit('staff-admin-write')
  @documentedKey()
  @ApiZodBody(reasonCommand)
  @ApiZodResponse(200, lifecycleView)
  deactivateCustomer(
    @userId() id: string,
    @Body(disclosureInput(reasonCommand)) input: Reason,
    @key() receipt: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.accounts.mutate(
      id.toLowerCase(),
      { kind: 'deactivateCustomer', ...input },
      receipt,
      req.authentication,
      AuditCorrelation.fromResponse(res),
    );
  }
}
