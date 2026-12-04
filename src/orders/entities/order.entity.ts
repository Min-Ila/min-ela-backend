import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { Relation } from 'typeorm';

import { WarehouseEntity } from '../../inventory/entities/warehouse.entity.js';
import { Package } from '../../modules/catalog/entities/package.entity.js';
import { Service } from '../../modules/catalog/entities/service.entity.js';
import { UserEntity } from '../../users/user.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';

@Entity('orders')
@ForeignKey('QuoteEntity', ['acceptedQuoteId', 'id'], ['id', 'orderId'], {
  name: 'FK_orders_accepted_quote',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@Index('UQ_orders_customer_service_draft', ['customerId', 'serviceId'], {
  unique: true,
  where: `"status" = 'DRAFT'`,
})
@Index('IDX_orders_customer_status', ['customerId', 'status'])
@Index('IDX_orders_warehouse_status', ['warehouseId', 'status'])
@Index('IDX_orders_status', ['status'])
@Index('IDX_orders_created_by', ['createdBy'])
@Index('IDX_orders_service_id', ['serviceId'])
@Index('IDX_orders_package_service', ['packageId', 'serviceId'])
@Index('IDX_orders_accepted_quote_id', ['acceptedQuoteId'])
@Index('IDX_orders_storage_completed_by', ['storageCompletedBy'])
@Check('CHK_orders_version', '"version" >= 1')
@Check('CHK_orders_creator_is_customer', '"created_by" = "customer_id"')
@Check('CHK_orders_updated_at', '"updated_at" >= "created_at"')
export class OrderEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // OrdersService allocates ORD numbers using orders_order_number_seq.
  @Column({ name: 'order_number', type: 'varchar', length: 30, unique: true })
  orderNumber!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  @Column({ name: 'service_id', type: 'integer' })
  serviceId!: number;

  @Column({ name: 'package_id', type: 'integer', nullable: true })
  packageId!: number | null;

  @Column({ name: 'warehouse_id', type: 'uuid', nullable: true })
  warehouseId!: string | null;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    enumName: 'order_status_enum',
    default: OrderStatus.DRAFT,
  })
  status!: OrderStatus;

  // The Quotes migration installs (accepted_quote_id, id) -> quotes(id, order_id).
  @Column({ name: 'accepted_quote_id', type: 'uuid', nullable: true })
  acceptedQuoteId!: string | null;

  // Backend-owned, versioned draft configuration; validation lives in Orders.
  @Column({
    name: 'request_config',
    type: 'jsonb',
    default: {},
  })
  requestConfig!: Record<string, unknown>;

  @Column({ name: 'customer_notes', type: 'text', nullable: true })
  customerNotes!: string | null;

  @Column({ name: 'internal_notes', type: 'text', nullable: true })
  internalNotes!: string | null;

  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt!: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ name: 'storage_completed_at', type: 'timestamptz', nullable: true })
  storageCompletedAt!: Date | null;

  @Column({ name: 'storage_completed_by', type: 'uuid', nullable: true })
  storageCompletedBy!: string | null;

  // Compare-and-swap updates will explicitly increment this value.
  @Column({ type: 'integer', default: 1 })
  version!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => Service, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'service_id',
    foreignKeyConstraintName: 'FK_orders_service',
  })
  service!: Relation<Service>;

  // A package must belong to this order's selected service.
  @ManyToOne(() => Package, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn([
    {
      name: 'package_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'FK_orders_package_service',
    },
    { name: 'service_id', referencedColumnName: 'serviceId' },
  ])
  package!: Relation<Package> | null;

  @ManyToOne(() => WarehouseEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'warehouse_id',
    foreignKeyConstraintName: 'FK_orders_warehouse',
  })
  warehouse!: Relation<WarehouseEntity> | null;

  @ManyToOne(() => UserEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'customer_id' })
  customer!: UserEntity;

  @ManyToOne(() => UserEntity, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'created_by' })
  creator!: UserEntity;

  @ManyToOne(() => UserEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'storage_completed_by' })
  storageCompletedByUser!: UserEntity | null;
}
