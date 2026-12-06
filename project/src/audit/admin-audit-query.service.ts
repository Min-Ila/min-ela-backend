import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import type { AuthenticationContext } from '../auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../auth/staff-session-revalidator.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import {
  auditEventTarget,
  userAuditContext,
  type AuditRequest,
} from './audit-event.js';
import { AuditLogEntity } from './audit-log.entity.js';
import { toAuditDetails, toAuditMetadata } from './audit-read-projections.js';
import { AuditService } from './audit.service.js';
import {
  invalidAuditInput,
  type AuditDetails,
  type AuditMetadata,
  type AuditPurposeInput,
  type AuditQuery,
  type Page,
} from './dto/admin-audit.dto.js';

const metadataColumns = [
  'event.id',
  'event.action',
  'event.eventCategory',
  'event.eventVersion',
  'event.actorType',
  'event.actorId',
  'event.entityType',
  'event.entityId',
  'event.requestId',
  'event.operationId',
  'event.createdAt',
];

const metadataPermission = PermissionRegistry.AUDIT_READ.code;
const detailPermission = PermissionRegistry.AUDIT_DETAILS_READ.code;

@Injectable()
export class AdminAuditQueryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly roles: RolesService,
    private readonly sessions: StaffSessionRevalidator,
    private readonly audit: AuditService,
  ) {}

  listAuditEvents(
    authentication: AuthenticationContext | undefined,
    input: AuditQuery,
  ): Promise<Page<AuditMetadata>> {
    const now = Date.now();
    return this.withAuthorizedAdmin(
      authentication,
      metadataPermission,
      async (manager) => {
        const { page, limit, category, action, entityType, entityId, actorId } =
          input;
        const interval = auditTimeWindow(input, now);
        const query = manager
          .getRepository(AuditLogEntity)
          .createQueryBuilder('event')
          .select(metadataColumns)
          .where(
            'event.createdAt >= :from AND event.createdAt < :to',
            interval,
          );

        if (category !== undefined)
          query.andWhere('event.eventCategory = :category', { category });
        if (action !== undefined)
          query.andWhere('event.action = :action', { action });
        if (entityType !== undefined)
          query.andWhere('event.entityType = :entityType', { entityType });
        if (entityId !== undefined)
          query.andWhere('event.entityId = :entityId', { entityId });
        if (actorId !== undefined)
          query.andWhere('event.actorId = :actorId', { actorId });

        // Concurrent writes can shift offset pages. Both queries use this window and filters.
        const [events, total] = await query
          .orderBy('event.createdAt', 'DESC')
          .addOrderBy('event.id', 'DESC')
          .offset((page - 1) * limit)
          .limit(limit)
          .getManyAndCount();

        return {
          items: events.map(toAuditMetadata),
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        };
      },
    );
  }

  readAuditDetails(
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
    eventId: string,
    { purpose }: AuditPurposeInput,
  ): Promise<AuditDetails> {
    return this.withAuthorizedAdmin(
      authentication,
      detailPermission,
      async (manager, actorId) => {
        const event = await manager
          .getRepository(AuditLogEntity)
          .createQueryBuilder('event')
          .select(metadataColumns)
          .addSelect([
            'event.actorRef',
            'event.beforeValue',
            'event.afterValue',
            'event.purposeCode',
            'event.reasonCode',
          ])
          .where('event.id = :eventId', { eventId })
          .getOne();
        if (!event) throw new NotFoundException();
        const details = toAuditDetails(event);

        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          action: 'AUDIT_DETAILS_DISCLOSED',
          eventCategory: 'SECURITY',
          entityType: auditEventTarget,
          entityId: event.id,
          purposeCode: 'AUDIT_DETAIL_READ',
          afterValue: { purpose },
        });
        return details;
      },
    );
  }

  private async withAuthorizedAdmin<T>(
    authentication: AuthenticationContext | undefined,
    permission: typeof metadataPermission | typeof detailPermission,
    read: (manager: EntityManager, actorId: string) => Promise<T>,
  ): Promise<T> {
    if (authentication?.kind !== 'staff-session' || !authentication.sessionId) {
      throw new ForbiddenException();
    }

    // Preserve Customer disclosure lock order: actor and role, exact grant, Staff session.
    // TypeORM resolves this promise only after commit.
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const actor = await manager
        .getRepository(UserEntity)
        .createQueryBuilder('actor')
        .select(['actor.id', 'actor.roleId'])
        .innerJoin('actor.role', 'actor_role')
        .where('actor.id = :id AND actor.roleId = :roleId', {
          id: authentication.account.id,
          roleId: authentication.account.roleId,
        })
        .andWhere('actor.status = :status AND actor_role.code = :role', {
          status: UserStatus.ACTIVE,
          role: RoleCode.ADMIN,
        })
        .setLock('pessimistic_read', undefined, ['actor', 'actor_role'])
        .getOne();
      if (
        !actor ||
        (await this.roles.lockPermissionScope(
          manager,
          actor.roleId,
          permission,
        )) !== PermissionScope.ALL
      ) {
        throw new ForbiddenException();
      }
      await this.sessions.assertCurrent(manager, authentication);
      return read(manager, actor.id);
    });
  }
}

const microsecondsPerDay = 86_400_000_000n;
const defaultWindow = 30n * microsecondsPerDay;
const maxWindow = 90n * microsecondsPerDay;
const earliestTimestamp = BigInt(Date.parse('0001-01-01T00:00:00Z')) * 1000n;

function parseTimestamp(timestamp: string): bigint {
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? '';
  return (
    BigInt(Date.parse(timestamp)) * 1000n +
    BigInt(fraction.padEnd(6, '0').slice(3))
  );
}

function formatTimestamp(microseconds: bigint): string {
  const remainder = ((microseconds % 1000n) + 1000n) % 1000n;
  const date = new Date(Number((microseconds - remainder) / 1000n));
  return `${date.toISOString().slice(0, -1)}${String(remainder).padStart(3, '0')}Z`;
}

function auditTimeWindow(input: AuditQuery, now: number) {
  const upperCap = BigInt(now) * 1000n;
  const requestedFrom =
    input.from === undefined ? undefined : parseTimestamp(input.from);
  const requestedTo =
    input.to === undefined ? undefined : parseTimestamp(input.to);
  const derivedTo =
    requestedFrom === undefined ? upperCap : requestedFrom + defaultWindow;
  const to = requestedTo ?? (derivedTo < upperCap ? derivedTo : upperCap);
  const from = requestedFrom ?? to - defaultWindow;

  if (
    from < earliestTimestamp ||
    from >= to ||
    to > upperCap ||
    to - from > maxWindow
  ) {
    throw invalidAuditInput();
  }
  return { from: formatTimestamp(from), to: formatTimestamp(to) };
}
