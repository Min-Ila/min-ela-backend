import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { RoleEntity } from './role.entity.js';
import { PermissionEntity } from '../permissions/permission.entity.js';
import { PermissionScope } from './permission-scope.enum.js';

@Entity('role_permissions')
@Index('IDX_role_permissions_permission_id', ['permissionId'])
export class RolePermissionEntity {
  @PrimaryColumn({
    name: 'role_id',
    type: 'integer',
  })
  roleId!: number;

  @PrimaryColumn({
    name: 'permission_id',
    type: 'integer',
  })
  permissionId!: number;

  @Column({
    type: 'enum',
    enum: PermissionScope,
    enumName: 'permission_scope_enum',
  })
  scope!: PermissionScope;

  @ManyToOne(() => RoleEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'role_id' })
  role!: RoleEntity;

  @ManyToOne(() => PermissionEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'permission_id' })
  permission!: PermissionEntity;
}
