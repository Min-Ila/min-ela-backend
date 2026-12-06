import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Exclusion,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('tax_rates')
@Check('CHK_tax_rates_code', `code ~ '[^[:space:]]'`)
@Check('CHK_tax_rates_name', `name ~ '[^[:space:]]'`)
@Check('CHK_tax_rates_percent', `rate_percent BETWEEN 0 AND 100`)
@Check(
  'CHK_tax_rates_effective_period',
  `isfinite(effective_from) AND (effective_to IS NULL OR (isfinite(effective_to) AND effective_to > effective_from))`,
)
@Check('CHK_tax_rates_timestamps', `updated_at >= created_at`)
@Exclusion(
  'EX_tax_rates_effective_period',
  `USING gist (code WITH =, tstzrange(effective_from, effective_to, '[)') WITH &&)`,
)
export class TaxRate {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_tax_rates',
  })
  id!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ name: 'rate_percent', type: 'numeric', precision: 7, scale: 4 })
  ratePercent!: string;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom!: Date;

  @Column({ name: 'effective_to', type: 'timestamptz', nullable: true })
  effectiveTo!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
