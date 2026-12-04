import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

import { QuoteStatus, QuoteType } from '../quote.enums.js';

@Entity('quotes')
@Unique('UQ_quotes_order_no', ['orderId', 'quoteNo'])
@Unique('UQ_quotes_id_order', ['id', 'orderId'])
@Index('IDX_quotes_service', ['serviceId'])
@Index('IDX_quotes_package_service', ['packageId', 'serviceId'])
@Index('IDX_quotes_accepted_by', ['acceptedBy'])
@Index('UQ_quotes_active_order', ['orderId'], {
  unique: true,
  where: `"status" = 'ACTIVE'`,
})
@ForeignKey('OrderEntity', ['orderId'], ['id'], {
  name: 'FK_quotes_order',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('Service', ['serviceId'], ['id'], {
  name: 'FK_quotes_service',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('Package', ['packageId', 'serviceId'], ['id', 'serviceId'], {
  name: 'FK_quotes_package_service',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('UserEntity', ['acceptedBy'], ['id'], {
  name: 'FK_quotes_accepted_by',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@Check('CHK_quotes_sequence', `quote_no >= 1 AND base_order_version >= 1`)
@Check('CHK_quotes_currency', `currency_code = 'SYP'`)
@Check(
  'CHK_quotes_snapshots',
  `jsonb_typeof(request_snapshot) = 'object'
    AND jsonb_typeof(components_snapshot) = 'object'
    AND (package_snapshot IS NULL OR jsonb_typeof(package_snapshot) = 'object')
    AND request_hash ~ '^[0-9A-Fa-f]{64}$'
    AND pricing_engine_version ~ '[^[:space:]]'`,
)
@Check(
  'CHK_quotes_amounts',
  `(subtotal >= 0 AND subtotal < 'Infinity'::numeric)
    AND (surcharge_total >= 0 AND surcharge_total < 'Infinity'::numeric)
    AND (discount_total >= 0 AND discount_total < 'Infinity'::numeric)
    AND (tax_total >= 0 AND tax_total < 'Infinity'::numeric)
    AND (service_total >= 0 AND service_total < 'Infinity'::numeric)
    AND (deposit_total >= 0 AND deposit_total < 'Infinity'::numeric)
    AND (grand_total >= 0 AND grand_total < 'Infinity'::numeric)`,
)
@Check(
  'CHK_quotes_totals',
  `service_total = subtotal + surcharge_total - discount_total + tax_total
    AND grand_total = service_total + deposit_total`,
)
@Check(
  'CHK_quotes_timestamps',
  `isfinite(created_at) AND isfinite(updated_at) AND isfinite(expires_at)
    AND updated_at >= created_at AND expires_at > created_at`,
)
@Check(
  'CHK_quotes_acceptance',
  `(status = 'ACCEPTED' AND quote_type = 'FINAL' AND accepted_at IS NOT NULL
      AND isfinite(accepted_at) AND accepted_at >= created_at AND accepted_at < expires_at
      AND accepted_by IS NOT NULL AND acceptance_snapshot IS NOT NULL
      AND jsonb_typeof(acceptance_snapshot) = 'object')
    OR (status <> 'ACCEPTED' AND accepted_at IS NULL AND accepted_by IS NULL
      AND acceptance_snapshot IS NULL)`,
)
export class QuoteEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_quotes' })
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ name: 'quote_no', type: 'integer' })
  quoteNo!: number;

  @Column({ name: 'service_id', type: 'integer' })
  serviceId!: number;

  @Column({ name: 'package_id', type: 'integer', nullable: true })
  packageId!: number | null;

  @Column({ name: 'base_order_version', type: 'integer' })
  baseOrderVersion!: number;

  @Column({
    name: 'quote_type',
    type: 'enum',
    enum: QuoteType,
    enumName: 'quote_type_enum',
  })
  quoteType!: QuoteType;

  @Column({
    type: 'enum',
    enum: QuoteStatus,
    enumName: 'quote_status_enum',
    default: QuoteStatus.ACTIVE,
  })
  status!: QuoteStatus;

  @Column({ name: 'request_snapshot', type: 'jsonb' })
  requestSnapshot!: Record<string, unknown>;

  @Column({ name: 'request_hash', type: 'char', length: 64 })
  requestHash!: string;

  @Column({ name: 'package_snapshot', type: 'jsonb', nullable: true })
  packageSnapshot!: Record<string, unknown> | null;

  @Column({ name: 'components_snapshot', type: 'jsonb' })
  componentsSnapshot!: Record<string, unknown>;

  @Column({ name: 'pricing_engine_version', type: 'varchar', length: 50 })
  pricingEngineVersion!: string;

  @Column({ name: 'currency_code', type: 'char', length: 3 })
  currencyCode!: string;

  @Column({ type: 'numeric', precision: 19, scale: 4 })
  subtotal!: string;

  @Column({ name: 'surcharge_total', type: 'numeric', precision: 19, scale: 4 })
  surchargeTotal!: string;

  @Column({ name: 'discount_total', type: 'numeric', precision: 19, scale: 4 })
  discountTotal!: string;

  @Column({ name: 'tax_total', type: 'numeric', precision: 19, scale: 4 })
  taxTotal!: string;

  @Column({ name: 'service_total', type: 'numeric', precision: 19, scale: 4 })
  serviceTotal!: string;

  @Column({ name: 'deposit_total', type: 'numeric', precision: 19, scale: 4 })
  depositTotal!: string;

  @Column({ name: 'grand_total', type: 'numeric', precision: 19, scale: 4 })
  grandTotal!: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true })
  acceptedAt!: Date | null;

  @Column({ name: 'accepted_by', type: 'uuid', nullable: true })
  acceptedBy!: string | null;

  @Column({ name: 'acceptance_snapshot', type: 'jsonb', nullable: true })
  acceptanceSnapshot!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
