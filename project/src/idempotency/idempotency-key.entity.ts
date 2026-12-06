import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { UserEntity } from '../users/user.entity.js';

export enum IdempotencyStatus {
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
}

export const IDEMPOTENCY_REQUEST_UNIQUE = 'UQ_idempotency_actor_scope_request';

@Entity('idempotency_keys')
@Unique(IDEMPOTENCY_REQUEST_UNIQUE, ['actorKey', 'scope', 'requestKey'])
@Index('idx_idempotency_expiration', ['expiresAt', 'id'])
export class IdempotencyKeyEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_idempotency_keys',
  })
  id!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_idempotency_user',
  })
  user?: UserEntity;

  @Column({ name: 'actor_key', type: 'varchar', length: 120 })
  actorKey!: string;

  @Column({ type: 'varchar', length: 100 })
  scope!: string;

  @Column({ name: 'request_key', type: 'varchar', length: 200 })
  requestKey!: string;

  @Column({ name: 'request_hash', type: 'char', length: 64 })
  requestHash!: string;

  @Column({
    type: 'enum',
    enum: IdempotencyStatus,
    enumName: 'idempotency_status_enum',
    default: IdempotencyStatus.IN_PROGRESS,
  })
  status!: IdempotencyStatus;

  @Column({ name: 'response_status', type: 'integer', nullable: true })
  responseStatus!: number | null;

  @Column({ name: 'response_body', type: 'jsonb', nullable: true })
  responseBody!: object | null;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;
}
