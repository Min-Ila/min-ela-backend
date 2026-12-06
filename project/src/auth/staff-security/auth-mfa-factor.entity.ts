import {
  Check,
  Column,
  Entity,
  JoinColumn,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { AuthAccountSecurityEntity } from './auth-account-security.entity.js';
import { StaffOnboardingEntity } from '../../staff-onboarding/staff-onboarding.entity.js';

@Entity('auth_mfa_factors')
@Index(
  'uq_auth_factors_onboarding_generation',
  ['onboardingId', 'onboardingGeneration'],
  { unique: true, where: 'onboarding_id IS NOT NULL' },
)
@Index('uq_auth_factors_user_generation', ['userId', 'factorGeneration'], {
  unique: true,
  where: 'user_id IS NOT NULL',
})
@Index('uq_auth_factors_user_active', ['userId'], {
  unique: true,
  where: "status = 'ACTIVE'",
})
@Check(
  'chk_auth_mfa_factors_1',
  `(user_id IS NOT NULL) <> (onboarding_id IS NOT NULL)`,
)
@Check(
  'chk_auth_mfa_factors_2',
  `(onboarding_id IS NOT NULL) = (onboarding_generation IS NOT NULL)
        AND (onboarding_generation IS NULL OR onboarding_generation > 0)
        AND factor_generation > 0 AND (last_accepted_step IS NULL OR last_accepted_step >= 0)`,
)
@Check(
  'chk_auth_mfa_factors_3',
  `status IN ('PENDING','VERIFIED','ACTIVE','REVOKED')
        AND (status NOT IN ('PENDING','VERIFIED') OR onboarding_id IS NOT NULL)
        AND (status <> 'ACTIVE' OR user_id IS NOT NULL)
        AND ((status = 'REVOKED' AND revoked_at IS NOT NULL AND secret_envelope IS NULL AND key_version IS NULL)
             OR (status <> 'REVOKED' AND revoked_at IS NULL AND secret_envelope IS NOT NULL
                 AND octet_length(secret_envelope) > 0 AND key_version IS NOT NULL AND key_version > 0))`,
)
@Check(
  'chk_auth_mfa_factors_4',
  `(enrolled_at IS NOT NULL) = (last_accepted_step IS NOT NULL)
        AND (status <> 'PENDING' OR enrolled_at IS NULL)
        AND (status NOT IN ('VERIFIED','ACTIVE') OR enrolled_at IS NOT NULL)
        AND (enrolled_at IS NULL OR enrolled_at >= created_at)
        AND (revoked_at IS NULL OR revoked_at >= coalesce(enrolled_at,created_at))`,
)
export class AuthMfaFactorEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'auth_mfa_factors_pkey',
  })
  id!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'onboarding_id', type: 'uuid', nullable: true })
  onboardingId!: string | null;

  @Column({ name: 'onboarding_generation', type: 'bigint', nullable: true })
  onboardingGeneration!: string | null;

  @Column({ name: 'factor_generation', type: 'bigint' })
  factorGeneration!: string;

  @Column({ name: 'secret_envelope', type: 'bytea', nullable: true })
  secretEnvelope!: Buffer | null;

  @Column({ name: 'key_version', type: 'smallint', nullable: true })
  keyVersion!: number | null;

  @Column({ name: 'last_accepted_step', type: 'bigint', nullable: true })
  lastAcceptedStep!: string | null;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'PENDING' })
  status!: string;

  @Column({ name: 'enrolled_at', type: 'timestamptz', nullable: true })
  enrolledAt!: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @ManyToOne(() => AuthAccountSecurityEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'fk_auth_factors_security',
  })
  security!: Relation<AuthAccountSecurityEntity> | null;

  @ManyToOne(() => StaffOnboardingEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'onboarding_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_auth_factors_onboarding',
  })
  onboarding!: Relation<StaffOnboardingEntity> | null;
}
