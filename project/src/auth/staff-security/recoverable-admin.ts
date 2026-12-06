import { UnauthorizedException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { UserStatus } from '../../users/user-status.enum.js';
import { UserEntity } from '../../users/user.entity.js';
import { StaffProfileEntity } from '../../staff-records/staff-profile.entity.js';
import { AuthAccountSecurityEntity } from './auth-account-security.entity.js';

const denied = () => new UnauthorizedException('Staff recovery is unavailable');

export async function lockRecoverableAdmin(
  manager: EntityManager,
  userId: string,
  allowSuspended = false,
) {
  const user = await manager.findOne(UserEntity, {
    where: { id: userId },
    lock: { mode: 'pessimistic_write' },
  });
  if (
    !user ||
    (user.status !== UserStatus.ACTIVE &&
      !(allowSuspended && user.status === UserStatus.SUSPENDED))
  )
    throw denied();
  const [registered]: { admin: boolean }[] = await manager.query(
    "SELECT code = 'ADMIN' AS admin FROM roles WHERE id = $1 FOR SHARE",
    [user.roleId],
  );
  const profile = await manager.findOne(StaffProfileEntity, {
    where: { userId },
    lock: { mode: 'pessimistic_read' },
  });
  const security = await manager.findOne(AuthAccountSecurityEntity, {
    where: { userId },
    lock: { mode: 'pessimistic_write' },
  });
  if (
    !registered?.admin ||
    !profile ||
    !security?.emailVerifiedAt ||
    !security.phoneVerifiedAt
  )
    throw denied();
  return { user, profile, security };
}
