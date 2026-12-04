import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { UserEntity } from '../../../users/user.entity.js';
import { FileReconcileState } from '../enums/file-reconcile-state.enum.js';
import { FileStatus } from '../enums/file-status.enum.js';

@Entity('files')
@Index('idx_files_reconcile_due', ['reconcileAfter', 'id'], {
  where: `"reconcile_state" = 'DUE'`,
})
@Index('idx_files_reconcile_running', ['reconcileLeaseExpiresAt', 'id'], {
  where: `"reconcile_state" = 'RUNNING'`,
})
@Check(
  'chk_files_original_metadata',
  `size_bytes > 0 AND checksum ~ '^[0-9a-f]{64}$'
   AND purpose IN ('SERVICE_COVER','PACKAGE_COVER')`,
)
@Check(
  'chk_files_provider_evidence',
  `((provider_asset_id IS NULL AND provider_revision IS NULL) OR
    (provider_asset_id IS NOT NULL AND provider_revision IS NOT NULL
     AND btrim(provider_asset_id) <> '' AND btrim(provider_revision) <> ''))
   AND (original_verified_at IS NULL OR
        (provider_asset_id IS NOT NULL AND uploaded_at IS NOT NULL AND uploaded_at <= original_verified_at))
   AND ((scan_passed_at IS NULL AND scan_policy_version IS NULL) OR
        (scan_passed_at IS NOT NULL AND scan_policy_version IS NOT NULL AND btrim(scan_policy_version) <> ''
         AND original_verified_at IS NOT NULL AND original_verified_at <= scan_passed_at))
   AND (status <> 'READY' OR (scan_passed_at IS NOT NULL AND reconcile_state = 'IDLE'
                             AND reconcile_outcome_code IS NULL))`,
)
@Check('chk_files_deletion', `(status = 'DELETED') = (deleted_at IS NOT NULL)`)
@Check(
  'chk_files_reconciliation',
  `reconcile_generation > 0 AND reconcile_attempts >= 0
   AND reconcile_state IN ('IDLE','DUE','RUNNING','REVIEW')
   AND (reconcile_state = 'DUE') = (reconcile_after IS NOT NULL)
   AND (reconcile_state = 'RUNNING') = (reconcile_lease_token IS NOT NULL)
   AND (reconcile_state = 'RUNNING') = (reconcile_lease_expires_at IS NOT NULL)
   AND (reconcile_state <> 'RUNNING' OR reconcile_attempts > 0)
   AND (reconcile_state NOT IN ('DUE','RUNNING','REVIEW') OR status = 'PENDING')
   AND (reconcile_state <> 'REVIEW' OR reconcile_outcome_code IS NOT NULL)
   AND (reconcile_outcome_code IS NULL OR reconcile_outcome_code ~ '^[A-Z][A-Z0-9_]{0,49}$')`,
)
export class FileEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'uploaded_by', type: 'uuid', nullable: true })
  uploadedBy!: string | null;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'uploaded_by' })
  uploader!: Relation<UserEntity> | null;

  @Column({ name: 'storage_key', type: 'varchar', length: 500, unique: true })
  storageKey!: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 100 })
  mimeType!: string;

  @Column({ name: 'size_bytes', type: 'bigint' })
  sizeBytes!: string;

  @Column({ type: 'char', length: 64 })
  checksum!: string;

  @Column({ type: 'varchar', length: 50 })
  purpose!: string;

  @Column({
    type: 'enum',
    enum: FileStatus,
    enumName: 'file_status_enum',
    default: FileStatus.PENDING,
  })
  status!: FileStatus;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  createdAt!: Date;

  @Column({ name: 'uploaded_at', type: 'timestamptz', nullable: true })
  uploadedAt!: Date | null;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @Column({
    name: 'provider_asset_id',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  providerAssetId!: string | null;

  @Column({
    name: 'provider_revision',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  providerRevision!: string | null;

  @Column({ name: 'original_verified_at', type: 'timestamptz', nullable: true })
  originalVerifiedAt!: Date | null;

  @Column({ name: 'scan_passed_at', type: 'timestamptz', nullable: true })
  scanPassedAt!: Date | null;

  @Column({
    name: 'scan_policy_version',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  scanPolicyVersion!: string | null;

  @Column({ name: 'reconcile_generation', type: 'bigint', default: 1 })
  reconcileGeneration!: string;

  @Column({
    name: 'reconcile_state',
    type: 'varchar',
    length: 16,
    default: FileReconcileState.IDLE,
  })
  reconcileState!: FileReconcileState;

  @Column({ name: 'reconcile_attempts', type: 'integer', default: 0 })
  reconcileAttempts!: number;

  @Column({ name: 'reconcile_after', type: 'timestamptz', nullable: true })
  reconcileAfter!: Date | null;

  @Column({ name: 'reconcile_lease_token', type: 'uuid', nullable: true })
  reconcileLeaseToken!: string | null;

  @Column({
    name: 'reconcile_lease_expires_at',
    type: 'timestamptz',
    nullable: true,
  })
  reconcileLeaseExpiresAt!: Date | null;

  @Column({
    name: 'reconcile_outcome_code',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  reconcileOutcomeCode!: string | null;
}
