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

import { StaffOnboardingEntity } from '../../staff-onboarding/staff-onboarding.entity.js';
import { UserEntity } from '../../users/user.entity.js';

@Entity('identity_provider_operations')
@Index(
  'uq_provider_operations_onboarding_intent',
  ['onboardingId', 'kind', 'generation'],
  { unique: true, where: 'onboarding_id IS NOT NULL' },
)
@Index('uq_provider_operations_onboarding_running', ['onboardingId'], {
  unique: true,
  where: "status = 'RUNNING' AND onboarding_id IS NOT NULL",
})
@Index('uq_provider_operations_user_intent', ['userId', 'kind', 'generation'], {
  unique: true,
  where: 'user_id IS NOT NULL',
})
@Index('uq_provider_operations_user_running', ['userId'], {
  unique: true,
  where: "status = 'RUNNING' AND user_id IS NOT NULL",
})
@Index('idx_provider_operations_due', ['nextAttemptAt', 'id'], {
  where: "status = 'PENDING'",
})
@Index('idx_provider_operations_expired', ['leaseExpiresAt', 'id'], {
  where: "status = 'RUNNING'",
})
@Check(
  'chk_identity_provider_operations_1',
  `(onboarding_id IS NOT NULL AND user_id IS NULL AND kind IN ('PROVISION_STAFF','SEND_INVITATION','RECONCILE_CANCELLATION'))
        OR (user_id IS NOT NULL AND onboarding_id IS NULL AND kind IN ('BLOCK_ACCOUNT','UNBLOCK_STAFF','REVOKE_PROVIDER_GRANTS'))`,
)
@Check(
  'chk_identity_provider_operations_2',
  `generation > 0 AND attempt_count BETWEEN 0 AND 5`,
)
@Check(
  'chk_identity_provider_operations_3',
  `provider_correlation IS NULL OR btrim(provider_correlation) <> ''`,
)
@Check(
  'chk_identity_provider_operations_4',
  `status IN ('PENDING','RUNNING','SUCCEEDED','SUPERSEDED','REVIEW')
        AND (status = 'PENDING') = (next_attempt_at IS NOT NULL)
        AND (status = 'RUNNING') = (lease_token IS NOT NULL)
        AND (status = 'RUNNING') = (lease_expires_at IS NOT NULL)
        AND (status <> 'RUNNING' OR attempt_count > 0)
        AND (status <> 'PENDING' OR attempt_count < 5)
        AND (status IN ('SUCCEEDED','SUPERSEDED','REVIEW')) = (finished_at IS NOT NULL)
        AND (status IN ('SUCCEEDED','SUPERSEDED','REVIEW')) = (outcome_code IS NOT NULL)
        AND (outcome_code IS NULL OR outcome_code IN
              ('CONFIRMED','STALE_INTENT','AMBIGUOUS','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED','UNSAFE_PREDECESSOR'))
        AND (status <> 'SUCCEEDED' OR outcome_code = 'CONFIRMED')
        AND (status <> 'SUPERSEDED' OR outcome_code = 'STALE_INTENT')
        AND (status <> 'REVIEW' OR outcome_code IN ('AMBIGUOUS','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED','UNSAFE_PREDECESSOR'))
        AND (finished_at IS NULL OR finished_at >= created_at)`,
)
export class IdentityProviderOperationEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'identity_provider_operations_pkey',
  })
  id!: string;

  @Column({ name: 'onboarding_id', type: 'uuid', nullable: true })
  onboardingId!: string | null;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'kind', type: 'varchar', length: 40 })
  kind!: string;

  @Column({ name: 'generation', type: 'bigint' })
  generation!: string;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'PENDING' })
  status!: string;

  @Column({
    name: 'provider_correlation',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  providerCorrelation!: string | null;

  @Column({ name: 'attempt_count', type: 'integer', default: 0 })
  attemptCount!: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt!: Date | null;

  @Column({ name: 'lease_token', type: 'uuid', nullable: true })
  leaseToken!: string | null;

  @Column({ name: 'lease_expires_at', type: 'timestamptz', nullable: true })
  leaseExpiresAt!: Date | null;

  @Column({ name: 'outcome_code', type: 'varchar', length: 50, nullable: true })
  outcomeCode!: string | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @ManyToOne(() => StaffOnboardingEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'onboarding_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_provider_operations_onboarding',
  })
  onboarding!: Relation<StaffOnboardingEntity> | null;

  @ManyToOne(() => UserEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_provider_operations_user',
  })
  user!: Relation<UserEntity> | null;
}
