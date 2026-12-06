import {
  Unique,
  Check,
  Column,
  Entity,
  JoinColumn,
  PrimaryColumn,
  ManyToOne,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { UserEntity } from '../../users/user.entity.js';
import { IdempotencyKeyEntity } from '../../idempotency/idempotency-key.entity.js';

@Entity('auth_account_security')
@Check(
  'chk_auth_account_security_1',
  `security_generation > 0 AND factor_generation > 0`,
)
@Check(
  'chk_auth_account_security_2',
  `provider_state IN ('UNCONFIRMED','ELIGIBLE','BLOCKED')
        AND (provider_state = 'UNCONFIRMED' OR provider_checked_at IS NOT NULL)`,
)
@Check(
  'chk_auth_account_security_3',
  `(recovery_marker_id IS NULL AND recovery_started_at IS NULL AND recovery_expires_at IS NULL)
        OR (recovery_marker_id IS NOT NULL AND recovery_started_at IS NOT NULL AND recovery_expires_at IS NOT NULL
         AND recovery_started_at <= updated_at AND recovery_expires_at > recovery_started_at)`,
)
@Check(
  'chk_auth_account_security_4',
  `mfa_enrolled_at <= updated_at AND (email_verified_at IS NULL OR email_verified_at <= updated_at)
        AND (phone_verified_at IS NULL OR phone_verified_at <= updated_at)
        AND (provider_checked_at IS NULL OR provider_checked_at <= updated_at)`,
)
@Unique('auth_account_security_recovery_marker_id_key', ['recoveryMarkerId'])
export class AuthAccountSecurityEntity {
  @PrimaryColumn({
    name: 'user_id',
    type: 'uuid',
    primaryKeyConstraintName: 'auth_account_security_pkey',
  })
  userId!: string;

  @Column({ name: 'security_generation', type: 'bigint', default: 1 })
  securityGeneration!: string;

  @Column({ name: 'factor_generation', type: 'bigint', default: 1 })
  factorGeneration!: string;

  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ name: 'phone_verified_at', type: 'timestamptz', nullable: true })
  phoneVerifiedAt!: Date | null;

  @Column({ name: 'mfa_enrolled_at', type: 'timestamptz' })
  mfaEnrolledAt!: Date;

  @Column({
    name: 'provider_state',
    type: 'varchar',
    length: 16,
    default: 'UNCONFIRMED',
  })
  providerState!: string;

  @Column({ name: 'provider_checked_at', type: 'timestamptz', nullable: true })
  providerCheckedAt!: Date | null;

  @Column({ name: 'recovery_marker_id', type: 'uuid', nullable: true })
  recoveryMarkerId!: string | null;

  @Column({ name: 'recovery_started_at', type: 'timestamptz', nullable: true })
  recoveryStartedAt!: Date | null;

  @Column({ name: 'recovery_expires_at', type: 'timestamptz', nullable: true })
  recoveryExpiresAt!: Date | null;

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
    foreignKeyConstraintName: 'fk_auth_security_user',
  })
  user!: Relation<UserEntity>;

  @ManyToOne(() => IdempotencyKeyEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'recovery_marker_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_auth_security_receipt',
  })
  receipt!: Relation<IdempotencyKeyEntity> | null;
}
