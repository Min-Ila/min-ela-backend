import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';

import { RoleEntity } from '../roles/role.entity.js';
import { UserStatus } from './user-status.enum.js';

@Entity('users')
@Index('IDX_users_role_id', ['roleId'])
@Index('UQ_users_email_lower', {
  synchronize: false,
})
@Check('CHK_users_first_name', `"first_name" ~ '[^[:space:]]'`)
@Check('CHK_users_last_name', `"last_name" ~ '[^[:space:]]'`)
@Check('CHK_users_phone_e164', `"phone" ~ '^[+][1-9][0-9]{1,14}$'`)
export class UserEntity {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
  })
  id!: string;

  @Column({
    name: 'auth0_id',
    type: 'varchar',
    length: 255,
    unique: true,
  })
  auth0Id!: string;

  @Column({
    type: 'varchar',
    length: 254,
  })
  email!: string;

  @Column({
    type: 'varchar',
    length: 16,
    unique: true,
  })
  phone!: string;

  @Column({
    name: 'first_name',
    type: 'varchar',
    length: 100,
  })
  firstName!: string;

  @Column({
    name: 'last_name',
    type: 'varchar',
    length: 100,
  })
  lastName!: string;

  @Column({
    name: 'role_id',
    type: 'integer',
  })
  roleId!: number;

  @Column({
    type: 'enum',
    enum: UserStatus,
    enumName: 'user_status_enum',
    default: UserStatus.ACTIVE,
  })
  status!: UserStatus;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
  })
  updatedAt!: Date;

  // ==========================================
  // Relations
  // ==========================================

  @ManyToOne(() => RoleEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'role_id',
  })
  role!: RoleEntity;
}
