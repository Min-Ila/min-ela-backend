import {
  Generated,
  Unique,
  Check,
  Column,
  Entity,
  JoinColumn,
  Index,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { UserEntity } from '../users/user.entity.js';
import { WarehouseEntity } from '../inventory/entities/warehouse.entity.js';

@Entity('staff_profiles')
@Index('idx_staff_profiles_warehouse', ['warehouseId'], {
  where: 'warehouse_id IS NOT NULL',
})
@Check('chk_staff_profiles_1', `employee_no > 0 AND updated_at >= created_at`)
@Unique('staff_profiles_employee_no_key', ['employeeNo'])
export class StaffProfileEntity {
  @PrimaryColumn({
    name: 'user_id',
    type: 'uuid',
    primaryKeyConstraintName: 'staff_profiles_pkey',
  })
  userId!: string;

  // The PostgreSQL driver supports non-primary identity; the decorator typing omits it.
  @Generated('identity' as never)
  @Column({
    name: 'employee_no',
    type: 'bigint',
    generatedIdentity: 'ALWAYS',
    insert: false,
    update: false,
  })
  employeeNo!: string;

  @Column({ name: 'warehouse_id', type: 'uuid', nullable: true })
  warehouseId!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @ManyToOne(() => UserEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_profiles_user',
  })
  user!: Relation<UserEntity>;

  @ManyToOne(() => WarehouseEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'warehouse_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_profiles_warehouse',
  })
  warehouse!: Relation<WarehouseEntity> | null;
}
