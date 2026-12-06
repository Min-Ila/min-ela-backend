import { Injectable, Module } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { RoleCode } from '../roles/role-code.enum.js';
import { UserStatus } from '../users/user-status.enum.js';
import { StaffProfileEntity } from './staff-profile.entity.js';

@Injectable()
export class StaffRecords {
  async createProfile(
    manager: EntityManager,
    userId: string,
    warehouseId: string | null,
    now: Date,
  ) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Staff profile creation requires an active transaction');
    await manager.insert(StaffProfileEntity, {
      userId,
      warehouseId,
      createdAt: now,
      updatedAt: now,
    });
    return manager.findOneByOrFail(StaffProfileEntity, { userId });
  }

  findProfile(manager: EntityManager, userId: string) {
    return manager.findOneBy(StaffProfileEntity, { userId });
  }

  hasStaffIdentity(manager: EntityManager, userId: string): Promise<boolean> {
    return manager
      .getRepository(StaffProfileEntity)
      .createQueryBuilder('profile')
      .innerJoin('profile.user', 'account')
      .innerJoin('account.role', 'role')
      .where('profile.userId = :userId AND role.code <> :customer', {
        userId,
        customer: RoleCode.CUSTOMER,
      })
      .getExists();
  }

  // The owning transaction holds the warehouse lock. Future assignment writers take it first.
  async lockAssignmentAccounts(
    manager: EntityManager,
    warehouseId: string,
    actorId: string,
  ) {
    await manager.query(
      `SELECT u.id FROM users u
       WHERE u.id = $2 OR EXISTS (
         SELECT 1 FROM staff_profiles p WHERE p.warehouse_id = $1 AND p.user_id = u.id
       ) ORDER BY u.id FOR SHARE OF u`,
      [warehouseId, actorId],
    );
  }

  hasActiveAssignment(
    manager: EntityManager,
    warehouseId: string,
  ): Promise<boolean> {
    return manager
      .getRepository(StaffProfileEntity)
      .createQueryBuilder('profile')
      .innerJoin('profile.user', 'account')
      .innerJoin('account.role', 'role')
      .where(
        'profile.warehouseId = :warehouseId AND account.status = :active AND role.code <> :customer',
        { warehouseId, active: UserStatus.ACTIVE, customer: RoleCode.CUSTOMER },
      )
      .getExists();
  }
}

@Module({ providers: [StaffRecords], exports: [StaffRecords] })
export class StaffRecordsModule {}
