import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Unique,
  Index,
  Check,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import type { Relation } from 'typeorm';

import { Area } from '../../geography/entities/area.entity.js';

@Entity('warehouses')
@Unique('UQ_warehouses_code', ['code'])
@Index('IDX_warehouses_area_id', ['areaId'])
@Check('CHK_warehouses_code', "code ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'")
@Check('CHK_warehouses_name', "name ~ '[^[:space:]]'")
@Check('CHK_warehouses_address', "address_line ~ '[^[:space:]]'")
@Check(
  'CHK_warehouses_coordinates',
  `(
    (latitude IS NULL AND longitude IS NULL)
    OR
    (
      latitude IS NOT NULL
      AND longitude IS NOT NULL
      AND latitude BETWEEN -90 AND 90
      AND longitude BETWEEN -180 AND 180
    )
  )`,
)
@Check(
  'CHK_warehouses_active_coordinates',
  'NOT is_active OR (latitude IS NOT NULL AND longitude IS NOT NULL)',
)
@Check('CHK_warehouses_timestamps', 'updated_at >= created_at')
@Check(
  'CHK_warehouses_eligibility_coordinates',
  'NOT is_staff_assignment_eligible OR (latitude IS NOT NULL AND longitude IS NOT NULL)',
)
export class WarehouseEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_warehouses',
  })
  id!: string;

  @Column({
    name: 'area_id',
    type: 'bigint',
  })
  areaId!: string;

  @ManyToOne(() => Area, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'area_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'FK_warehouses_area_id',
  })
  area!: Relation<Area>;

  @Column({
    type: 'varchar',
    length: 30,
  })
  code!: string;

  @Column({
    type: 'varchar',
    length: 150,
  })
  name!: string;

  @Column({
    name: 'address_line',
    type: 'varchar',
    length: 500,
  })
  addressLine!: string;

  @Column({
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  latitude!: string | null;

  @Column({
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
  })
  longitude!: string | null;

  @Column({
    name: 'is_active',
    type: 'boolean',
    default: false,
  })
  isActive!: boolean;

  @Column({
    name: 'is_staff_assignment_eligible',
    type: 'boolean',
    default: false,
  })
  isStaffAssignmentEligible!: boolean;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  updatedAt!: Date;
}
