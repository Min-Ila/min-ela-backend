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
  UpdateDateColumn,
} from 'typeorm';

import type { Relation } from 'typeorm';

import { Address } from '../../geography/entities/address.entity.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import { OrderEntity } from './order.entity.js';

@Entity('order_stops')
@Unique('UQ_order_stops_id_order_id', ['id', 'orderId'])
@Unique('UQ_order_stops_order_sequence', ['orderId', 'sequenceNo'])
@Index('IDX_order_stops_address_id', ['addressId'])
@Index('IDX_order_stops_order_type', ['orderId', 'stopType'])
@Check('CHK_order_stops_sequence', '"sequence_no" >= 1')
@Check(
  'CHK_order_stops_contact_name',
  `"contact_name" IS NULL OR "contact_name" ~ '[^[:space:]]'`,
)
@Check(
  'CHK_order_stops_contact_phone',
  `"contact_phone" IS NULL OR "contact_phone" ~ '^[+][1-9][0-9]{1,14}$'`,
)
@Check(
  'CHK_order_stops_window',
  `("window_start_at" IS NULL AND "window_end_at" IS NULL)
    OR ("window_start_at" IS NOT NULL AND "window_end_at" IS NOT NULL
        AND "window_end_at" > "window_start_at")`,
)
@Check('CHK_order_stops_updated_at', '"updated_at" >= "created_at"')
export class OrderStopEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  // Optional live address reference; the independent snapshot is retained.
  @Column({ name: 'address_id', type: 'uuid', nullable: true })
  addressId!: string | null;

  @Column({ name: 'sequence_no', type: 'integer' })
  sequenceNo!: number;

  @Column({
    name: 'stop_type',
    type: 'enum',
    enum: OrderStopType,
    enumName: 'order_stop_type_enum',
  })
  stopType!: OrderStopType;

  // Backend-owned snapshot of the address used for this stop.
  @Column({ name: 'address_snapshot', type: 'jsonb' })
  addressSnapshot!: Record<string, unknown>;

  @Column({
    name: 'contact_name',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  contactName!: string | null;

  @Column({
    name: 'contact_phone',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  contactPhone!: string | null;

  @Column({ name: 'window_start_at', type: 'timestamptz', nullable: true })
  windowStartAt!: Date | null;

  @Column({ name: 'window_end_at', type: 'timestamptz', nullable: true })
  windowEndAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => OrderEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;

  @ManyToOne(() => Address, {
    nullable: true,
    onDelete: 'SET NULL',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'address_id',
    foreignKeyConstraintName: 'FK_order_stops_address',
  })
  address!: Relation<Address> | null;
}
