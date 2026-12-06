import { HttpStatus, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { AuthAccountSecurityEntity } from './auth-account-security.entity.js';

const eligibleAdmins = `
  FROM users u
  JOIN roles r ON r.id = u.role_id
  JOIN staff_profiles p ON p.user_id = u.id
  JOIN auth_account_security s ON s.user_id = u.id
  JOIN auth_mfa_factors f ON f.user_id = u.id AND f.factor_generation = s.factor_generation
  LEFT JOIN warehouses w ON w.id = p.warehouse_id
  WHERE r.code = 'ADMIN' AND u.status = 'ACTIVE'
    AND s.email_verified_at IS NOT NULL AND s.phone_verified_at IS NOT NULL
    AND s.provider_state = 'ELIGIBLE' AND s.provider_checked_at IS NOT NULL
    AND s.recovery_marker_id IS NULL AND f.status = 'ACTIVE'
    AND (p.warehouse_id IS NULL OR w.is_staff_assignment_eligible IS TRUE)`;

@Injectable()
export class StaffAccountSecurity {
  async countEligibleAdmins(manager: EntityManager): Promise<number> {
    this.requireTransaction(manager);
    const [result]: { count: number }[] = await manager.query(
      `SELECT count(*)::int AS count ${eligibleAdmins}`,
    );
    return result.count;
  }

  async assertElectiveAdminLossAllowed(manager: EntityManager, userId: string) {
    this.requireTransaction(manager);
    const [{ last }]: { last: boolean }[] = await manager.query(
      `SELECT (count(*) = 1 AND bool_or(u.id = $1)) AS last ${eligibleAdmins}`,
      [userId],
    );
    if (last)
      throw new BusinessException(
        'LAST_ELIGIBLE_ADMIN',
        'This change would remove the last eligible administrator',
        HttpStatus.CONFLICT,
      );
  }

  // Call after the eligibility lock and the account/profile locks.
  lock(manager: EntityManager, userId: string) {
    return manager.findOne(AuthAccountSecurityEntity, {
      where: { userId },
      lock: { mode: 'pessimistic_write' },
    });
  }

  async advanceGenerations(
    manager: EntityManager,
    locked: AuthAccountSecurityEntity,
    replaceFactor: boolean,
  ) {
    this.requireTransaction(manager);
    const result = await manager.update(
      AuthAccountSecurityEntity,
      {
        userId: locked.userId,
        securityGeneration: locked.securityGeneration,
        factorGeneration: locked.factorGeneration,
      },
      {
        securityGeneration: () => 'security_generation + 1',
        ...(replaceFactor && {
          factorGeneration: () => 'factor_generation + 1',
        }),
        updatedAt: () =>
          "greatest(clock_timestamp(), updated_at + interval '1 microsecond')",
      },
    );
    if (result.affected !== 1)
      throw new Error('Account security fence changed');
  }

  private requireTransaction(manager: EntityManager) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Account security requires an active transaction');
  }
}
