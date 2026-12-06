import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { TransportMode } from '../enums/transport-mode.enum.js';
import { OrderEntity } from './order.entity.js';

@Entity('order_transport_details')
@Check(
  'CHK_order_transport_details_count',
  '"trip_count" IS NULL OR "trip_count" >= 1',
)
@Check(
  'CHK_order_transport_details_standard',
  `"transport_mode" <> 'STANDARD' OR "trip_count" IS NULL`,
)
@Check('CHK_order_transport_details_updated_at', '"updated_at" >= "created_at"')
export class OrderTransportDetailsEntity {
  @PrimaryColumn({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({
    name: 'transport_mode',
    type: 'enum',
    enum: TransportMode,
    enumName: 'transport_mode_enum',
  })
  transportMode!: TransportMode;

  @Column({ name: 'trip_count', type: 'integer', nullable: true })
  tripCount!: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @OneToOne(() => OrderEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
}
