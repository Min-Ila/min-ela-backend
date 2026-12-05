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

import { UserEntity } from '../users/user.entity.js';
import type {
  AuditCategory,
  AuditPurposeCode,
  AuditReasonCode,
} from './audit-event.js';

export enum WorkflowActorType {
  USER = 'USER',
  SYSTEM = 'SYSTEM',
  WORKER = 'WORKER',
  BOOTSTRAP = 'BOOTSTRAP',
}

@Entity('audit_logs')
@Index('idx_audit_logs_created_at_id', { synchronize: false })
@Check(
  'CHK_audit_logs_event_category',
  `"event_category" IN ('BUSINESS', 'SECURITY')`,
)
@Check('CHK_audit_logs_event_version', '"event_version" > 0')
export class AuditLogEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_audit_logs' })
  id!: string;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'actor_id', foreignKeyConstraintName: 'FK_audit_actor' })
  actor?: UserEntity;

  @Column({
    name: 'actor_type',
    type: 'enum',
    enum: WorkflowActorType,
    enumName: 'workflow_actor_type_enum',
  })
  actorType!: WorkflowActorType;

  @Column({ name: 'actor_ref', type: 'varchar', length: 200, nullable: true })
  actorRef!: string | null;

  @Column({ type: 'varchar', length: 100 })
  action!: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 100 })
  entityType!: string;

  @Column({ name: 'entity_id', type: 'varchar', length: 200, nullable: true })
  entityId!: string | null;

  @Column({ name: 'before_value', type: 'jsonb', nullable: true })
  beforeValue!: object | null;

  @Column({ name: 'after_value', type: 'jsonb', nullable: true })
  afterValue!: object | null;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress!: string | null;

  @Column({ name: 'request_id', type: 'varchar', length: 100, nullable: true })
  requestId!: string | null;

  @Column({
    name: 'event_category',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  eventCategory!: AuditCategory | null;

  @Column({ name: 'event_version', type: 'smallint', nullable: true })
  eventVersion!: number | null;

  @Column({ name: 'operation_id', type: 'uuid', nullable: true })
  operationId!: string | null;

  @Column({ name: 'reason_code', type: 'varchar', length: 50, nullable: true })
  reasonCode!: AuditReasonCode | null;

  @Column({ name: 'purpose_code', type: 'varchar', length: 50, nullable: true })
  purposeCode!: AuditPurposeCode | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
