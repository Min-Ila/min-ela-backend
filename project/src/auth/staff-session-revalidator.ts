import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EntityManager } from 'typeorm';

import type { Environment } from '../config/env.validation.js';
import { WarehouseEntity } from '../inventory/entities/warehouse.entity.js';
import { RoleCode } from '../roles/role-code.enum.js';
import type { PermissionScope } from '../roles/permission-scope.enum.js';
import type { RolesService } from '../roles/roles.service.js';
import type { PermissionCode } from '../permissions/permission-registry.js';
import { RoleEntity } from '../roles/role.entity.js';
import { StaffProfileEntity } from '../staff-records/staff-profile.entity.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import type { AuthenticationContext } from './auth-request.interface.js';
import { AuthAccountSecurityEntity } from './staff-security/auth-account-security.entity.js';
import { AuthMfaFactorEntity } from './staff-security/auth-mfa-factor.entity.js';
import { AuthSessionEntity } from './staff-security/auth-session.entity.js';
import { sessionIsLive } from './staff-security/staff-session-records.service.js';

export const STAFF_PROVIDER_PAIR = Symbol('STAFF_PROVIDER_PAIR');

type StaffSession = Extract<AuthenticationContext, { kind: 'staff-session' }>;

// Call after locking and accepting the actor under the owning feature's policy.
export async function revalidateStaffGrant(
  manager: EntityManager,
  session: StaffSession,
  roles: Pick<RolesService, 'lockPermissionScope'>,
  sessions: Pick<StaffSessionRevalidator, 'assertCurrent'>,
  permission: PermissionCode,
  expectedScope: PermissionScope,
) {
  const scope = await roles.lockPermissionScope(
    manager,
    session.account.roleId,
    permission,
  );
  if (scope !== expectedScope) return false;
  await sessions.assertCurrent(manager, session);
  return true;
}

@Injectable()
export class StaffSessionRevalidator {
  constructor(
    @Optional() private readonly config?: ConfigService<Environment, true>,
    @Optional()
    @Inject(STAFF_PROVIDER_PAIR)
    private readonly providerPair?: { clientId: string; connection: string },
  ) {}

  async assertCurrent(
    manager: EntityManager,
    session: StaffSession,
  ): Promise<void> {
    const current = await this.readCurrent(
      manager,
      session.account.id,
      session.sessionId,
    );
    if (
      current.account.roleId !== session.account.roleId ||
      current.account.role.code !== session.account.role?.code ||
      current.account.auth0Id !== session.account.auth0Id
    )
      throw new ForbiddenException();
  }

  async readCurrent(
    manager: EntityManager,
    userId: string,
    sessionId: string,
    writeSession = false,
  ) {
    const { account, security, factor } = await this.readEligibleAccount(
      manager,
      userId,
    );
    const session = await manager.findOne(AuthSessionEntity, {
      where: { id: sessionId, userId },
      lock: { mode: writeSession ? 'pessimistic_write' : 'pessimistic_read' },
    });
    const [{ now }]: { now: Date }[] = await manager.query(
      'SELECT clock_timestamp() AS now',
    );
    if (
      !session ||
      !this.acceptsProvider(
        session.providerClientId,
        session.providerConnection,
      ) ||
      !sessionIsLive(session, security, now)
    )
      throw new ForbiddenException();
    return { account, session, security, factor, now };
  }

  acceptsProvider(clientId: string, connection: string) {
    const clients =
      this.config?.get('AUTH0_STAFF_CLIENT_IDS', { infer: true }) ?? [];
    const connections =
      this.config?.get('AUTH0_STAFF_CONNECTIONS', { infer: true }) ?? [];
    const pair =
      this.providerPair ??
      (clients.length === 1 && connections.length === 1
        ? { clientId: clients[0], connection: connections[0] }
        : undefined);
    return (
      pair?.clientId === clientId &&
      pair.connection === connection &&
      clients.includes(clientId) &&
      connections.includes(connection)
    );
  }

  async readEligibleAccount(
    manager: EntityManager,
    userId: string,
    changeFactor = false,
  ) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new ForbiddenException();

    const lock = { mode: 'pessimistic_read' } as const;
    const account = await manager.findOne(UserEntity, {
      where: { id: userId },
      lock,
    });
    if (!account || account.status !== UserStatus.ACTIVE)
      throw new ForbiddenException();
    const role = await manager.findOne(RoleEntity, {
      where: { id: account.roleId },
      lock,
    });
    if (
      !role ||
      role.code === RoleCode.CUSTOMER ||
      !Object.values(RoleCode).includes(role.code)
    )
      throw new ForbiddenException();
    const profile = await manager.findOne(StaffProfileEntity, {
      where: { userId },
      lock,
    });
    if (
      !profile ||
      (profile.warehouseId === null && role.code !== RoleCode.ADMIN) ||
      (profile.warehouseId !== null &&
        !(await manager.existsBy(WarehouseEntity, {
          id: profile.warehouseId,
          isStaffAssignmentEligible: true,
        })))
    )
      throw new ForbiddenException();

    const security = await manager.findOne(AuthAccountSecurityEntity, {
      where: { userId },
      lock,
    });
    if (
      !security?.emailVerifiedAt ||
      !security.phoneVerifiedAt ||
      !security.providerCheckedAt ||
      security.providerState !== 'ELIGIBLE' ||
      security.recoveryMarkerId !== null
    )
      throw new ForbiddenException();
    const factor = await manager.findOne(AuthMfaFactorEntity, {
      where: {
        userId,
        status: 'ACTIVE',
        factorGeneration: security.factorGeneration,
      },
      lock: changeFactor ? { mode: 'pessimistic_write' } : lock,
    });
    if (
      !factor?.enrolledAt ||
      !factor.secretEnvelope ||
      !factor.keyVersion ||
      factor.lastAcceptedStep === null
    )
      throw new ForbiddenException();
    account.role = role;
    return { account, security, factor };
  }
}
