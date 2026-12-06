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

import { OrderEntity } from './order.entity.js';

@Entity('order_property_details')
@Check(
  'CHK_order_property_details_required',
  '"area_m2" IS NOT NULL OR "rooms_count" IS NOT NULL',
)
@Check(
  'CHK_order_property_details_area',
  `"area_m2" IS NULL OR ("area_m2" > 0 AND "area_m2" <> 'NaN'::numeric)`,
)
@Check(
  'CHK_order_property_details_rooms',
  '"rooms_count" IS NULL OR "rooms_count" >= 0',
)
@Check('CHK_order_property_details_updated_at', '"updated_at" >= "created_at"')
export class OrderPropertyDetailsEntity {
  @PrimaryColumn({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  // PostgreSQL numeric values are returned as strings by the pg driver.
  @Column({
    name: 'area_m2',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  areaM2!: string | null;

  @Column({ name: 'rooms_count', type: 'integer', nullable: true })
  roomsCount!: number | null;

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
