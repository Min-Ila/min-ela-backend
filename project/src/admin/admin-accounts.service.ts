import {
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import {
  AuditCorrelation,
  staffInvitationReasons,
  userAuditContext,
  type AuditRequest,
} from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticationContext } from '../auth/auth-request.interface.js';
import { ProviderIntents } from '../auth/provider-operations/provider-operations.module.js';
import { accountProviderWorkState } from '../auth/provider-operations/provider-work-state.js';
import { lockAdminEligibility } from '../auth/staff-security/admin-eligibility-lock.js';
import { AuthMfaFactorEntity } from '../auth/staff-security/auth-mfa-factor.entity.js';
import { StaffAccountSecurity } from '../auth/staff-security/staff-account-security.service.js';
import { StaffSessionRecords } from '../auth/staff-security/staff-session-records.service.js';
import { staffTransaction } from '../auth/staff-security/staff-transaction.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import type { WorkState } from '../customer/dto/admin-customer.dto.js';
import {
  GeographyAccessService,
  requireGeographyStaffSession,
} from '../geography/services/geography-access.service.js';
import {
  CUSTOMER_DEACTIVATE_SCOPE,
  CUSTOMER_SUSPEND_SCOPE,
  IdempotencyService,
  STAFF_DEACTIVATE_SCOPE,
  STAFF_REACTIVATE_SCOPE,
  STAFF_ROLE_SCOPE,
  STAFF_SUSPEND_SCOPE,
  STAFF_WAREHOUSE_SCOPE,
} from '../idempotency/idempotency.service.js';
import { WarehouseReferences } from '../inventory/warehouse-references.service.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RoleEntity } from '../roles/role.entity.js';
import { StaffProfileEntity } from '../staff-records/staff-profile.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import { UserEntity } from '../users/user.entity.js';

export const staffRole = z.enum([
  RoleCode.ADMIN,
  RoleCode.OPERATIONS,
  RoleCode.INVENTORY,
  RoleCode.FIELD_TEAM_LEADER,
]);
export const staffReason = z.enum(staffInvitationReasons);
export const reasonCommand = z.strictObject({ reason: staffReason });
export const changeRole = reasonCommand.extend({ role: staffRole });
export const assignWarehouse = reasonCommand.extend({
  warehouseId: z.uuid().nullable(),
});
export const suspendCustomer = reasonCommand.extend({
  acknowledgeNoReactivation: z.literal(true),
});
const pageNumber = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(1).max(max))
    .default(fallback);
export const staffQuery = z.strictObject({
  id: z.uuid().optional(),
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    // oxlint-disable-next-line eslint/no-control-regex -- Account names reject NUL and surrogates.
    .refine((name) => !/[\u0000\p{Cs}]/u.test(name))
    .optional(),
  status: z.enum(UserStatus).optional(),
  role: staffRole.optional(),
  warehouseId: z.uuid().optional(),
  page: pageNumber(1000, 1),
  limit: pageNumber(100, 20),
});

type StaffRole = z.infer<typeof staffRole>;
type Reason = z.infer<typeof staffReason>;
type Command = { reason: Reason } & (
  | { kind: 'role'; role: StaffRole }
  | { kind: 'warehouse'; warehouseId: string | null }
  | {
      kind:
        | 'suspendStaff'
        | 'deactivateStaff'
        | 'reactivateStaff'
        | 'suspendCustomer'
        | 'deactivateCustomer';
    }
);

const scope = {
  role: STAFF_ROLE_SCOPE,
  warehouse: STAFF_WAREHOUSE_SCOPE,
  suspendStaff: STAFF_SUSPEND_SCOPE,
  deactivateStaff: STAFF_DEACTIVATE_SCOPE,
  reactivateStaff: STAFF_REACTIVATE_SCOPE,
  suspendCustomer: CUSTOMER_SUSPEND_SCOPE,
  deactivateCustomer: CUSTOMER_DEACTIVATE_SCOPE,
} as const;
const statusPermission = PermissionRegistry.USERS_STATUS_UPDATE.code;
const permission = {
  role: PermissionRegistry.STAFF_ROLE_UPDATE.code,
  warehouse: PermissionRegistry.STAFF_WAREHOUSE_UPDATE.code,
  suspendStaff: statusPermission,
  deactivateStaff: statusPermission,
  reactivateStaff: statusPermission,
  suspendCustomer: statusPermission,
  deactivateCustomer: statusPermission,
} as const;

type StaffRow = {
  id: string;
  first_name: string;
  last_name: string;
  created_at: Date;
  status: UserStatus;
  role: StaffRole;
  employee_no: string;
  warehouse_id: string | null;
  provider_work: WorkState;
};

function toStaffView(row: StaffRow) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    status: row.status,
    role: row.role,
    employeeNumber: row.employee_no,
    warehouseId: row.warehouse_id,
    createdAt: row.created_at.toISOString(),
    providerOperation: row.provider_work,
  };
}

const staffRoles = staffRole.options;
const staffFrom = `FROM users u JOIN roles r ON r.id = u.role_id
  JOIN staff_profiles p ON p.user_id = u.id`;
const staffProjection = `SELECT u.id, u.first_name, u.last_name, u.status, u.created_at,
  r.code AS role, p.employee_no::text AS employee_no, p.warehouse_id,
  ${accountProviderWorkState('u.id')} AS provider_work ${staffFrom}`;
const conflict = (code: string, message: string) =>
  new BusinessException(code, message, HttpStatus.CONFLICT);
const missingProfile = () =>
  new BusinessException(
    'STAFF_PROFILE_REQUIRED',
    'Staff profile is required',
    HttpStatus.FORBIDDEN,
  );
const warehouseIneligible = () =>
  conflict('WAREHOUSE_INELIGIBLE', 'An eligible Staff assignment is required');

@Injectable()
export class AdminAccounts {
  constructor(
    private readonly db: DataSource,
    private readonly access: GeographyAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly warehouses: WarehouseReferences,
    private readonly security: StaffAccountSecurity,
    private readonly sessions: StaffSessionRecords,
    private readonly provider: ProviderIntents,
    private readonly audit: AuditService,
  ) {}

  async listStaff({
    page,
    limit,
    id,
    name,
    status,
    role,
    warehouseId,
  }: z.infer<typeof staffQuery>) {
    const predicates = ['r.code = ANY($1::text[])'];
    const parameters: (string | number | StaffRole[])[] = [staffRoles];
    if (id) predicates.push(`u.id = $${parameters.push(id)}`);
    if (status) predicates.push(`u.status = $${parameters.push(status)}`);
    if (role) predicates.push(`r.code = $${parameters.push(role)}`);
    if (warehouseId)
      predicates.push(`p.warehouse_id = $${parameters.push(warehouseId)}`);
    if (name) {
      const index = parameters.push(`%${name.replace(/[!%_]/g, '!$&')}%`);
      predicates.push(`(u.first_name ILIKE $${index} ESCAPE '!'
        OR u.last_name ILIKE $${index} ESCAPE '!'
        OR (u.first_name || ' ' || u.last_name) ILIKE $${index} ESCAPE '!')`);
    }
    const where = predicates.join(' AND ');
    const [{ total }]: { total: number }[] = await this.db.query(
      `SELECT count(*)::int AS total ${staffFrom} WHERE ${where}`,
      parameters,
    );
    const limitIndex = parameters.push(limit);
    const offsetIndex = parameters.push((page - 1) * limit);
    const rows: StaffRow[] = await this.db.query(
      `${staffProjection} WHERE ${where} ORDER BY u.created_at DESC, u.id DESC
       LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      parameters,
    );
    return {
      items: rows.map(toStaffView),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getStaff(id: string, manager = this.db.manager) {
    const [row]: StaffRow[] = await manager.query(
      `${staffProjection} WHERE r.code = ANY($1::text[]) AND u.id = $2`,
      [staffRoles, id],
    );
    if (row) return toStaffView(row);
    const [known]: { staff: boolean }[] = await manager.query(
      `SELECT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1 AND r.code = ANY($2::text[])) AS staff`,
      [id, staffRoles],
    );
    if (known.staff) throw missingProfile();
    throw new NotFoundException();
  }

  async mutate(
    id: string,
    command: Command,
    key: string | undefined,
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
  ) {
    const actor = requireGeographyStaffSession(authentication);
    const customer =
      command.kind === 'suspendCustomer' ||
      command.kind === 'deactivateCustomer';
    const assignment = command.kind === 'role' || command.kind === 'warehouse';
    const reactivation = command.kind === 'reactivateStaff';
    const fingerprint = [id, command.reason];
    if (command.kind === 'role') fingerprint.push(command.role);
    if (command.kind === 'warehouse')
      fingerprint.push(command.warehouseId ?? '');
    const receiptRequest = this.idempotency.identifyForUser(
      actor.account.id,
      scope[command.kind],
      key,
      fingerprint,
    );
    return staffTransaction(this.db, async (manager) => {
      await lockAdminEligibility(manager);
      const receipt = await this.idempotency.begin(manager, receiptRequest);
      const observed =
        assignment || reactivation
          ? await manager.findOneBy(StaffProfileEntity, { userId: id })
          : null;
      const warehouseIds = new Set<string>();
      if (observed?.warehouseId) warehouseIds.add(observed.warehouseId);
      if (command.kind === 'warehouse' && command.warehouseId)
        warehouseIds.add(command.warehouseId);
      await this.warehouses.lockAssignmentRows(manager, [...warehouseIds]);
      await manager.query(
        'SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [[actor.account.id, id]],
      );
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        authentication,
        permission[command.kind],
      );
      const target = await manager.findOne(UserEntity, {
        where: { id },
        relations: { role: true },
      });
      if (
        !target ||
        (customer
          ? target.role.code !== RoleCode.CUSTOMER
          : !staffRole.safeParse(target.role.code).success)
      )
        throw new NotFoundException();
      const profile = customer
        ? null
        : await manager.findOne(StaffProfileEntity, {
            where: { userId: id },
            lock: { mode: 'pessimistic_write' },
          });
      if (!customer && !profile) throw missingProfile();
      if (
        (assignment || reactivation) &&
        (profile?.warehouseId ?? null) !== (observed?.warehouseId ?? null)
      )
        throw conflict(
          'WAREHOUSE_ASSIGNMENT_CONFLICT',
          'Staff assignment changed',
        );
      if (id === actorId && command.kind !== 'warehouse')
        throw new ForbiddenException();
      this.idempotency.assertMatchingRequest(receipt, receiptRequest);
      const replay =
        this.idempotency.response<Record<string, unknown>>(receipt);
      if (replay) return replay.body;

      const context = {
        ...userAuditContext(actorId, request),
        eventCategory: 'SECURITY',
        entityType: 'user',
        entityId: id,
      } as const;
      const locked = customer ? null : await this.security.lock(manager, id);
      if (!customer && !locked) throw missingProfile();

      if (command.kind === 'role' || command.kind === 'warehouse') {
        if (!profile || !locked) throw missingProfile();
        if (target.status === UserStatus.DEACTIVATED)
          throw conflict('CONFLICT', 'Deactivated Staff cannot be changed');
        const nextRole =
          command.kind === 'role' ? command.role : target.role.code;
        const nextWarehouse =
          command.kind === 'warehouse'
            ? command.warehouseId
            : profile.warehouseId;
        const changed =
          nextRole !== target.role.code ||
          nextWarehouse !== profile.warehouseId;
        if (!nextWarehouse && nextRole !== RoleCode.ADMIN)
          throw warehouseIneligible();
        if (nextWarehouse)
          await this.warehouses.lockAssignableWarehouse(manager, nextWarehouse);
        if (changed) {
          if (command.kind === 'role') {
            const role = await manager.findOneByOrFail(RoleEntity, {
              code: command.role,
            });
            if (target.role.code === RoleCode.ADMIN)
              await this.security.assertElectiveAdminLossAllowed(manager, id);
            await manager.update(UserEntity, id, { roleId: role.id });
          } else {
            await manager.update(StaffProfileEntity, id, {
              warehouseId: nextWarehouse,
              updatedAt: () => 'greatest(clock_timestamp(), updated_at)',
            });
          }
          await this.security.advanceGenerations(manager, locked, false);
          const revokedCount = await this.sessions.revoke(
            manager,
            id,
            command.kind === 'role' ? 'ROLE_CHANGE' : 'ASSIGNMENT_CHANGE',
          );
          if (command.kind === 'role') {
            await this.audit.append(manager, {
              ...context,
              action: 'STAFF_ROLE_CHANGED',
              reasonCode: 'ROLE_CHANGE',
              beforeValue: { role: staffRole.parse(target.role.code) },
              afterValue: {
                role: command.role,
                reason: command.reason,
                revokedCount,
              },
            });
          } else {
            await this.audit.append(manager, {
              ...context,
              action: 'STAFF_WAREHOUSE_CHANGED',
              reasonCode: 'ASSIGNMENT_CHANGE',
              beforeValue: { warehouseId: profile.warehouseId },
              afterValue: {
                warehouseId: nextWarehouse,
                reason: command.reason,
                revokedCount,
              },
            });
          }
        }
        const view = await this.getStaff(id, manager);
        await this.idempotency.complete(
          manager,
          receipt.id,
          actorId,
          200,
          view,
        );
        return view;
      }

      const before = target.status;
      const after =
        command.kind === 'suspendCustomer' || command.kind === 'suspendStaff'
          ? UserStatus.SUSPENDED
          : command.kind === 'reactivateStaff'
            ? before
            : UserStatus.DEACTIVATED;
      if (
        before === UserStatus.DEACTIVATED ||
        (after === UserStatus.SUSPENDED &&
          before !==
            (reactivation ? UserStatus.SUSPENDED : UserStatus.ACTIVE)) ||
        (reactivation && before !== UserStatus.SUSPENDED)
      )
        throw conflict('CONFLICT', 'Unsupported account status transition');
      let revokedCount = 0;
      let reactivationIntent:
        Awaited<ReturnType<ProviderIntents['enqueueReactivation']>> | undefined;
      if (reactivation) {
        if (
          !profile ||
          !locked ||
          locked.recoveryMarkerId ||
          !locked.emailVerifiedAt ||
          !locked.phoneVerifiedAt ||
          !/^auth0\|staff-[a-f0-9-]{36}$/.test(target.auth0Id)
        )
          throw conflict(
            'CONFLICT',
            'Staff reactivation prerequisites are incomplete',
          );
        if (profile.warehouseId)
          await this.warehouses.lockAssignableWarehouse(
            manager,
            profile.warehouseId,
          );
        else if (target.role.code !== RoleCode.ADMIN)
          throw warehouseIneligible();
        const factor = await manager.findOne(AuthMfaFactorEntity, {
          where: {
            userId: id,
            factorGeneration: locked.factorGeneration,
            status: 'ACTIVE',
          },
          lock: { mode: 'pessimistic_read' },
        });
        if (
          !factor?.secretEnvelope ||
          !factor.enrolledAt ||
          !factor.keyVersion ||
          factor.lastAcceptedStep === null
        )
          throw conflict(
            'CONFLICT',
            'Staff reactivation prerequisites are incomplete',
          );
        reactivationIntent = await this.provider.enqueueReactivation(
          manager,
          target,
          locked.securityGeneration,
        );
      } else {
        if (target.role.code === RoleCode.ADMIN)
          await this.security.assertElectiveAdminLossAllowed(manager, id);
        await manager.update(UserEntity, id, { status: after });
        if (locked) {
          await this.security.advanceGenerations(manager, locked, false);
          revokedCount = await this.sessions.revoke(
            manager,
            id,
            'ACCOUNT_CHANGED',
          );
        }
        await this.provider.enqueueDirection(manager, target, 'BLOCK_ACCOUNT');
      }

      const [{ state }]: { state: WorkState }[] = await manager.query(
        `SELECT ${accountProviderWorkState('$1::uuid')} AS state`,
        [id],
      );
      const action = reactivation
        ? 'STAFF_REACTIVATION_REQUESTED'
        : after === UserStatus.SUSPENDED
          ? 'ACCOUNT_SUSPENDED'
          : 'ACCOUNT_DEACTIVATED';
      if (!reactivationIntent || reactivationIntent.queued)
        await this.audit.append(manager, {
          ...context,
          action,
          ...(reactivationIntent && {
            operation: AuditCorrelation.fromOperation(
              reactivationIntent.operationId,
            ),
          }),
          reasonCode: reactivation
            ? 'STAFF_REACTIVATION'
            : (
                {
                  SECURITY: 'SECURITY_RISK',
                  POLICY: 'POLICY_VIOLATION',
                  EMPLOYMENT: 'EMPLOYMENT_ENDED',
                  DATA_CORRECTION: 'ACCOUNT_STATUS_CHANGE',
                  OPERATIONS: 'ACCOUNT_STATUS_CHANGE',
                } as const
              )[command.reason],
          beforeValue: { status: before },
          afterValue: {
            status: after,
            reason: command.reason,
            revokedCount,
            workState: state,
          },
        });
      const view = { id, status: after, providerOperation: state };
      await this.idempotency.complete(
        manager,
        receipt.id,
        actorId,
        reactivation ? 202 : 200,
        view,
      );
      return view;
    });
  }
}
