import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Exclusion,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { ServiceComponent } from '../../catalog/entities/service-component.entity.js';
import { Service } from '../../catalog/entities/service.entity.js';
import { Package } from '../../catalog/entities/package.entity.js';
import { DeliveryZone } from '../../../geography/entities/delivery-zone.entity.js';
import { PRICING_UNITS } from '../rate-registry.js';
import type { PricingUnit } from '../rate-registry.js';

@Entity('price_rates')
@Index('IDX_price_rates_lookup', [
  'rateType',
  'currencyCode',
  'componentId',
  'serviceId',
  'packageId',
  'deliveryZoneId',
  'effectiveFrom',
])
@Index('IDX_price_rates_component_id', ['componentId'])
@Index('IDX_price_rates_service_id', ['serviceId'])
@Index('IDX_price_rates_package_id', ['packageId'])
@Index('IDX_price_rates_delivery_zone_id', ['deliveryZoneId'])
@Check(
  'CHK_price_rates_scope_ids',
  `(component_id IS NULL OR component_id > 0) AND (service_id IS NULL OR service_id > 0) AND (package_id IS NULL OR package_id > 0) AND (delivery_zone_id IS NULL OR delivery_zone_id > 0)`,
)
@Check(
  'CHK_price_rates_rate_type',
  `rate_type ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'`,
)
@Check('CHK_price_rates_amount', `amount >= 0 AND amount < 'Infinity'::numeric`)
@Check('CHK_price_rates_currency', `currency_code = 'SYP'`)
@Check('CHK_price_rates_scope', `service_id IS NULL OR package_id IS NULL`)
@Check(
  'CHK_price_rates_package_base',
  `rate_type <> 'PACKAGE_BASE' OR (package_id IS NOT NULL AND service_id IS NULL AND component_id IS NULL AND pricing_unit = 'FIXED')`,
)
@Check(
  'CHK_price_rates_effective_period',
  `isfinite(effective_from) AND (effective_to IS NULL OR (isfinite(effective_to) AND effective_to > effective_from))`,
)
@Check('CHK_price_rates_timestamps', `updated_at >= created_at`)
@Exclusion(
  'EX_price_rates_effective_period',
  `USING gist (
    rate_type WITH =,
    currency_code WITH =,
    (COALESCE(component_id, 0)) WITH =,
    (COALESCE(service_id, 0)) WITH =,
    (COALESCE(package_id, 0)) WITH =,
    (COALESCE(delivery_zone_id, 0)) WITH =,
    tstzrange(effective_from, effective_to, '[)') WITH &&
  )`,
)
export class PriceRate {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_price_rates',
  })
  id!: string;

  @Column({ name: 'rate_type', type: 'varchar', length: 50 })
  rateType!: string;

  @Column({ name: 'component_id', type: 'integer', nullable: true })
  componentId!: number | null;

  @Column({ name: 'service_id', type: 'integer', nullable: true })
  serviceId!: number | null;

  @Column({ name: 'package_id', type: 'integer', nullable: true })
  packageId!: number | null;

  @Column({ name: 'delivery_zone_id', type: 'integer', nullable: true })
  deliveryZoneId!: number | null;

  @Column({ type: 'numeric', precision: 19, scale: 4 })
  amount!: string;

  @Column({ name: 'currency_code', type: 'char', length: 3 })
  currencyCode!: string;

  @Column({
    name: 'pricing_unit',
    type: 'enum',
    enum: [...PRICING_UNITS],
    enumName: 'pricing_unit_enum',
  })
  pricingUnit!: PricingUnit;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom!: Date;

  @Column({ name: 'effective_to', type: 'timestamptz', nullable: true })
  effectiveTo!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @ManyToOne(() => ServiceComponent, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'component_id',
    foreignKeyConstraintName: 'FK_price_rates_component_id',
  })
  component?: Relation<ServiceComponent> | null;

  @ManyToOne(() => Service, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'service_id',
    foreignKeyConstraintName: 'FK_price_rates_service_id',
  })
  service?: Relation<Service> | null;

  @ManyToOne(() => Package, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'package_id',
    foreignKeyConstraintName: 'FK_price_rates_package_id',
  })
  package?: Relation<Package> | null;

  @ManyToOne(() => DeliveryZone, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'delivery_zone_id',
    foreignKeyConstraintName: 'FK_price_rates_delivery_zone_id',
  })
  deliveryZone?: Relation<DeliveryZone> | null;
}
