import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';

import { UserEntity } from '../../users/user.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { OrderEntity } from './order.entity.js';

// Local declaration for starter metadata only. The shared actor enum's
// ownership and SQL creation are coordinated with Audit before migration.
type WorkflowActorType = 'USER' | 'SYSTEM';

@Entity('order_status_history')
@Unique('UQ_order_status_history_order_version', ['orderId', 'orderVersion'])
@Index('IDX_order_status_history_changed_by', ['changedBy'])
@Check('CHK_order_status_history_version', '"order_version" >= 2')
@Check('CHK_order_status_history_transition', '"from_status" <> "to_status"')
@Check(
  'CHK_order_status_history_actor',
  `("actor_type" = 'USER' AND "changed_by" IS NOT NULL)
    OR ("actor_type" = 'SYSTEM' AND "changed_by" IS NULL)`,
)
@Check(
  'CHK_order_status_history_reason',
  `"reason" IS NULL OR char_length(btrim("reason")) BETWEEN 1 AND 2000`,
)
export class OrderStatusHistoryEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ name: 'from_status', type: 'enum', enum: OrderStatus, enumName: 'order_status_enum' })
  fromStatus!: OrderStatus;

  @Column({ name: 'to_status', type: 'enum', enum: OrderStatus, enumName: 'order_status_enum' })
  toStatus!: OrderStatus;

  @Column({ name: 'action_code', type: 'varchar', length: 50 })
  actionCode!: string;

  @Column({ name: 'changed_by', type: 'uuid', nullable: true })
  changedBy!: string | null;

  @Column({ name: 'actor_type', type: 'enum', enum: ['USER', 'SYSTEM'], enumName: 'workflow_actor_type_enum' })
  actorType!: WorkflowActorType;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ name: 'order_version', type: 'integer' })
  orderVersion!: number;

  @CreateDateColumn({ name: 'changed_at', type: 'timestamptz' })
  changedAt!: Date;

  @ManyToOne(() => OrderEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;

  @ManyToOne(() => UserEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'changed_by' })
  actor!: UserEntity | null;
}
