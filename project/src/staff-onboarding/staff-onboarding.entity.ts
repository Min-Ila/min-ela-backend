import {
  Unique,
  Check,
  Column,
  Entity,
  JoinColumn,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { RoleEntity } from '../roles/role.entity.js';
import { WarehouseEntity } from '../inventory/entities/warehouse.entity.js';
import { UserEntity } from '../users/user.entity.js';

@Entity('staff_onboardings')
@Index('uq_staff_onboardings_bootstrap', ['kind'], {
  unique: true,
  where: "kind = 'BOOTSTRAP'",
})
@Index('uq_staff_onboardings_email', ['targetEmail'], {
  unique: true,
  where: "state = 'OPEN' AND target_email IS NOT NULL",
})
@Index('uq_staff_onboardings_phone', ['targetPhone'], {
  unique: true,
  where: "state = 'OPEN' AND target_phone IS NOT NULL",
})
@Index('uq_staff_onboardings_subject', ['providerSubject'], {
  unique: true,
  where: "state = 'OPEN' AND provider_subject IS NOT NULL",
})
@Index('idx_staff_onboardings_expiry', ['expiresAt', 'id'], {
  where: "state = 'OPEN'",
})
@Check(
  'chk_staff_onboardings_1',
  `state IN ('OPEN','REVOKED','ACTIVATED') AND generation > 0`,
)
@Check(
  'chk_staff_onboardings_2',
  `(kind = 'BOOTSTRAP' AND issued_by_user_id IS NULL AND warehouse_id IS NULL
          AND bootstrap_operator_ref IS NOT NULL AND btrim(bootstrap_operator_ref) <> '')
        OR (kind = 'INVITATION' AND issued_by_user_id IS NOT NULL AND bootstrap_operator_ref IS NULL)`,
)
@Check(
  'chk_staff_onboardings_3',
  `(provider_subject IS NULL AND provider_client_id IS NULL AND provider_connection IS NULL)
        OR (provider_subject IS NOT NULL AND btrim(provider_subject) <> ''
         AND provider_client_id IS NOT NULL AND btrim(provider_client_id) <> ''
         AND provider_connection IS NOT NULL AND btrim(provider_connection) <> '')`,
)
@Check(
  'chk_staff_onboardings_4',
  `(state = 'OPEN' AND target_email IS NOT NULL AND target_email = lower(btrim(target_email))
         AND target_email ~ '^[^[:space:]@]+@[^[:space:]@]+$'
         AND target_phone IS NOT NULL AND target_phone ~ '^[+][1-9][0-9]{1,14}$')
        OR (state <> 'OPEN' AND target_email IS NULL AND target_phone IS NULL
         AND provider_subject IS NULL AND email_verified_at IS NULL AND phone_verified_at IS NULL)`,
)
@Check(
  'chk_staff_onboardings_5',
  `(state = 'OPEN' AND accepted_at IS NULL AND verifier_digest IS NOT NULL
         AND octet_length(verifier_digest) = 32 AND verifier_key_version IS NOT NULL AND verifier_key_version > 0)
        OR ((state <> 'OPEN' OR accepted_at IS NOT NULL) AND verifier_digest IS NULL AND verifier_key_version IS NULL)`,
)
@Check(
  'chk_staff_onboardings_6',
  `expires_at > issued_at AND issued_at >= created_at AND updated_at >= issued_at`,
)
@Check(
  'chk_staff_onboardings_7',
  `accepted_at IS NULL OR (accepted_at >= issued_at AND accepted_at < expires_at AND accepted_at <= updated_at)`,
)
@Check(
  'chk_staff_onboardings_8',
  `email_verified_at IS NULL OR (accepted_at IS NOT NULL AND provider_subject IS NOT NULL
        AND email_verified_at >= accepted_at AND email_verified_at < expires_at AND email_verified_at <= updated_at)`,
)
@Check(
  'chk_staff_onboardings_9',
  `phone_verified_at IS NULL OR (accepted_at IS NOT NULL AND provider_subject IS NOT NULL
        AND phone_verified_at >= accepted_at AND phone_verified_at < expires_at AND phone_verified_at <= updated_at)`,
)
@Check(
  'chk_staff_onboardings_10',
  `(state = 'ACTIVATED') = (activated_at IS NOT NULL)
        AND (state = 'ACTIVATED') = (activated_user_id IS NOT NULL)
        AND (state = 'REVOKED') = (revoked_at IS NOT NULL)`,
)
@Check(
  'chk_staff_onboardings_11',
  `activated_at IS NULL OR (accepted_at IS NOT NULL AND activated_at >= accepted_at
        AND activated_at < expires_at AND activated_at <= updated_at)`,
)
@Check(
  'chk_staff_onboardings_12',
  `revoked_at IS NULL OR (revoked_at >= coalesce(accepted_at, issued_at) AND revoked_at <= updated_at)`,
)
@Unique('staff_onboardings_activated_user_id_key', ['activatedUserId'])
export class StaffOnboardingEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'staff_onboardings_pkey',
  })
  id!: string;

  @Column({ name: 'kind', type: 'varchar', length: 16 })
  kind!: string;

  @Column({ name: 'state', type: 'varchar', length: 16, default: 'OPEN' })
  state!: string;

  @Column({ name: 'generation', type: 'bigint', default: 1 })
  generation!: string;

  @Column({
    name: 'target_email',
    type: 'varchar',
    length: 254,
    nullable: true,
  })
  targetEmail!: string | null;

  @Column({ name: 'target_phone', type: 'varchar', length: 16, nullable: true })
  targetPhone!: string | null;

  @Column({ name: 'intended_role_id', type: 'integer' })
  intendedRoleId!: number;

  @Column({ name: 'warehouse_id', type: 'uuid', nullable: true })
  warehouseId!: string | null;

  @Column({ name: 'issued_by_user_id', type: 'uuid', nullable: true })
  issuedByUserId!: string | null;

  @Column({
    name: 'bootstrap_operator_ref',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  bootstrapOperatorRef!: string | null;

  @Column({ name: 'issued_at', type: 'timestamptz', default: () => 'now()' })
  issuedAt!: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'verifier_digest', type: 'bytea', nullable: true })
  verifierDigest!: Buffer | null;

  @Column({ name: 'verifier_key_version', type: 'smallint', nullable: true })
  verifierKeyVersion!: number | null;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true })
  acceptedAt!: Date | null;

  @Column({
    name: 'provider_subject',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  providerSubject!: string | null;

  @Column({
    name: 'provider_client_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  providerClientId!: string | null;

  @Column({
    name: 'provider_connection',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  providerConnection!: string | null;

  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ name: 'phone_verified_at', type: 'timestamptz', nullable: true })
  phoneVerifiedAt!: Date | null;

  @Column({ name: 'activated_user_id', type: 'uuid', nullable: true })
  activatedUserId!: string | null;

  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true })
  activatedAt!: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @ManyToOne(() => RoleEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'intended_role_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_onboardings_role',
  })
  role!: Relation<RoleEntity>;

  @ManyToOne(() => WarehouseEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'warehouse_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_onboardings_warehouse',
  })
  warehouse!: Relation<WarehouseEntity> | null;

  @ManyToOne(() => UserEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'issued_by_user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_onboardings_issuer',
  })
  issuer!: Relation<UserEntity> | null;

  @ManyToOne(() => UserEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'activated_user_id',
    referencedColumnName: 'id',
    foreignKeyConstraintName: 'fk_staff_onboardings_activated',
  })
  activated!: Relation<UserEntity> | null;
}
